import { detectQuotaError } from '@/lib/api-usage-tracker';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { productionLimit, limitAdvice, HardBudgetError } from '@/lib/production-limit';
import { failureReasonFromResponse } from '@/lib/pipeline-failure';
import { toSsePayload } from '@/lib/pipeline-error';
import { TaskBudget } from '@/lib/task-budget';
import { checkVideoBudget } from '@/lib/video-budget';
import { runVideoEngineChain } from '@/lib/video-engine-chain';
import { withVideoPlugin } from '@/lib/plugin-chain-router';
import { registerVideoProvider, clearVideoProviders } from '@/lib/video-providers/registry';
import { clearProviderHealth } from '@/lib/provider-health-cache';
import { HybridOrchestrator } from '@/services/hybrid-orchestrator';
import type { VideoProvider } from '@/lib/video-providers/types';

beforeEach(() => {
  clearVideoProviders();
  clearProviderHealth();
  vi.stubEnv('MOCK_ENGINES', '0');
  vi.stubEnv('PLUGIN_CHAIN_MODE', 'primary');
});
afterEach(() => {
  clearVideoProviders();
  clearProviderHealth();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
function provider(id: string, priority: number, generate: VideoProvider['generate']) {
  registerVideoProvider({
    id,
    name: id,
    priority,
    supportsImage2Video: true,
    supportsText2Video: true,
    supportsSubjectReference: true,
    supportsLastFrame: false,
    acceptsInlineImages: true,
    maxDurationSec: 15,
    available: () => true,
    generate,
  });
}
const paid = () =>
  vi.fn(async () => ({ provider: 'minimax-video', videoUrl: 'https://example.invalid/demo.mp4' }));

it('uses actionable, non-sensitive advice with explicit precedence', () => {
  expect(failureReasonFromResponse(402, { code: 'budget_exceeded', error: 'quota exhausted' })).toBe(
    limitAdvice.budget,
  );
  expect(failureReasonFromResponse(429, { message: 'account balance not enough' })).toBe(limitAdvice.quota);
  expect(failureReasonFromResponse(429, { message: 'Too Many Requests' })).toBe(limitAdvice.rate);
  expect(failureReasonFromResponse(503, { message: 'private-url' })).toBe(limitAdvice.unavailable);
  expect(toSsePayload(Error('2056: rate limit')).userMsg).toBe(limitAdvice.quota);
  expect(toSsePayload(Error('HTTP 429')).userMsg).toBe(limitAdvice.rate);
  expect(productionLimit({ guard: { level: 'hard_block' }, status: 429 })).toBe('budget');
  expect(productionLimit(new Error('timeout'))).toBeNull();
  expect(productionLimit({ status: 402 })).toBeNull();
  expect(productionLimit(Error('当前仍放行但接近预算'))).toBeNull();
});

it('stops paid plugins, inline retry and legacy fallback before a submitted call', async () => {
  const first = paid(),
    second = paid(),
    legacy = vi.fn(async () => 'fallback');
  provider('seedance-ark', 1, first);
  provider('minimax-video', 2, second);
  const budget = new TaskBudget(1);
  await expect(
    withVideoPlugin({ prompt: 'x', firstFrameUrl: 'data:image/png;base64,AA==' }, legacy, undefined, (id) =>
      checkVideoBudget(budget, id, 5),
    ),
  ).rejects.toMatchObject({ code: 'budget_exceeded' });
  expect(first).not.toHaveBeenCalled();
  expect(second).not.toHaveBeenCalled();
  expect(legacy).not.toHaveBeenCalled();
  expect(budget.snapshot().spentCny).toBe(0);
});

it('distinguishes upstream quota from a hard cap, then checks the next candidate', async () => {
  const fallback = paid(),
    legacy = vi.fn(async () => 'legacy'),
    attempts: string[] = [];
  provider('seedance-ark', 1, async () => {
    throw Error('429 account balance not enough');
  });
  provider('minimax-video', 2, fallback);
  const url = await withVideoPlugin({ prompt: 'hello' }, legacy, undefined, (id) => attempts.push(id));
  expect(url).toBe('https://example.invalid/demo.mp4');
  expect(attempts).toEqual(['seedance-ark', 'minimax-video']);
  expect(fallback).toHaveBeenCalledTimes(1);
  expect(legacy).not.toHaveBeenCalled();
});

it('propagates a plugin budget error without sending its details to telemetry or trying the next engine', async () => {
  const next = paid(),
    fallback = vi.fn(async () => 'fallback');
  provider('one', 1, async () => {
    throw Object.assign(Error('private-alias timeout'), { code: 'budget_exceeded' });
  });
  provider('two', 2, next);
  const e = await withVideoPlugin({ prompt: 'x' }, fallback).catch((e) => e);
  expect(toSsePayload(e)).toMatchObject({
    code: 'HARD_BUDGET',
    retryable: false,
    terminal: true,
    userMsg: limitAdvice.budget,
  });
  expect(JSON.stringify(toSsePayload(e))).not.toContain('private-alias');
  expect(next).not.toHaveBeenCalled();
  expect(fallback).not.toHaveBeenCalled();
});

it('stops the paid chain even when a provider wraps the budget rejection in a failed request', async () => {
  const next = paid(), fallback = vi.fn(async () => 'fallback');
  provider('one', 1, async () => {
    throw Object.assign(Error('private-alias timeout'), {
      status: 429, error: { code: 'budget_exceeded', message: 'private invoice' },
    });
  });
  provider('two', 2, next);
  await expect(withVideoPlugin({ prompt: 'x' }, fallback)).rejects.toThrow(limitAdvice.budget);
  expect(next).not.toHaveBeenCalled();
  expect(fallback).not.toHaveBeenCalled();
});

it('gives explicit quota errors priority over a 429 wrapper and handles nested hard limits', () => {
  expect(productionLimit({ status: 429, error: { code: 'insufficient_quota' } })).toBe('quota');
  expect(productionLimit({ code: 'insufficient_quota' }, 429)).toBe('quota');
  expect(productionLimit({ error: { guard: { level: 'hard_block' } } }, 429)).toBe('budget');
  expect(productionLimit({ status: 402, error: { message: 'Vendor refusal' } })).toBeNull();
  expect(productionLimit({ status: 429, error: { code: 'rate_limited' } })).toBe('rate');
  expect(productionLimit({ code: 'budget_exceeded', error: { code: 'rate_limited' } })).toBe('budget');
});

it('does not mark a healthy legacy engine down when a user hits a hard cap', async () => {
  const attempt = vi.fn(async () => {
    throw new HardBudgetError();
  });
  const markFatal = vi.fn();
  await expect(
    runVideoEngineChain(['a', 'b'], attempt, { isHealthy: () => true, markFatal, isValidUrl: () => true }),
  ).rejects.toThrow(limitAdvice.budget);
  expect(attempt).toHaveBeenCalledTimes(1);
  expect(markFatal).not.toHaveBeenCalled();
});

it('respects exact boundaries and checks accepted duration tiers', () => {
  const b = new TaskBudget(1);
  expect(() => checkVideoBudget(b, 'kling', 3)).not.toThrow();
  expect(() => checkVideoBudget(b, 'kling', 6)).toThrow(HardBudgetError);
  b.request(0.9, 'first');
  expect(() => checkVideoBudget(b, 'minimax-video', 5)).toThrow(HardBudgetError);
  expect(() => checkVideoBudget(new TaskBudget(0), 'seedance-ark', 8)).not.toThrow();
});

it('stops the orchestrator before a first over-budget video and never enters the rescue passes', async () => {
  // Constructor also registers builtins asynchronously. Finish that load before installing a test provider.
  await import('@/lib/video-providers/builtins');
  clearVideoProviders();
  vi.stubEnv('TASK_BUDGET_CNY', '0.01');
  const generate = paid();
  provider('seedance-ark', 1, generate);
  const orch = new HybridOrchestrator();
  const boards = [1, 2].map((shotNumber) => ({
    shotNumber,
    imageUrl: 'https://example.invalid/board.png',
    prompt: '树影',
  }));
  const shots = boards.map(({ shotNumber }) => ({
    shotNumber,
    sceneDescription: '公园',
    characters: [],
    action: '树影',
    duration: 5,
  }));
  await expect(
    orch.runVideoProducer(boards as any, 'auto', [], [], { title: '树影', shots } as any),
  ).rejects.toMatchObject({ code: 'budget_exceeded', completed: [] });
  expect(generate).not.toHaveBeenCalled();
}, 15000);

vi.mock('@/lib/last-frame-extractor', () => ({
  extractLastFrame: async () => null,
  extractMiddleFrame: async () => null,
}));

it.each([false, true])(
  'keeps the completed shot when the next quote or actual settlement exhausts the task budget, overrun=%s',
  async (overrun) => {
    await import('@/lib/video-providers/builtins');
    clearVideoProviders();
    vi.stubEnv('TASK_BUDGET_CNY', '8');
    const generate = vi.fn(async () => ({
      provider: 'seedance-ark',
      videoUrl: 'https://example.invalid/first.mp4',
      arkUsage: {
        model: 'fixture',
        resolution: '720p',
        completionTokens: 15000,
        estCostCny: overrun ? 9 : 7.5,
      },
    }));
    provider('seedance-ark', 1, generate);
    const orch = new HybridOrchestrator();
    const boards = [1, 2].map((shotNumber) => ({
      shotNumber,
      imageUrl: 'https://example.invalid/board.png',
      prompt: '树影',
    }));
    const shots = boards.map(({ shotNumber }) => ({
      shotNumber,
      sceneDescription: '公园',
      characters: [],
      action: '日落',
      duration: 5,
    }));
    const stop = await orch
      .runVideoProducer(boards as any, 'auto', [], [], { title: '公园', shots } as any)
      .catch((e) => e);
    expect(stop).toMatchObject({
      code: 'budget_exceeded',
      completed: [{ shotNumber: 1, videoUrl: 'https://example.invalid/first.mp4' }],
    });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(toSsePayload(stop))).not.toContain('first.mp4');
  },
  15000,
);

it('does not run speculative paid shadow video when a task cap is active', async () => {
  vi.stubEnv('PLUGIN_CHAIN_MODE', 'shadow');
  vi.stubEnv('PLUGIN_CHAIN_SHADOW_RATE', '1');
  const generate = paid();
  provider('shadow', 1, generate);
  const legacy = vi.fn(async () => 'legacy');
  expect(await withVideoPlugin({ prompt: 'x' }, legacy, undefined, () => {})).toBe('legacy');
  expect(generate).not.toHaveBeenCalled();
  expect(legacy).toHaveBeenCalledTimes(1);
});

it('keeps an engine permission refusal out of the balance advice and the telemetry payload', () => {
  const message = 'Insufficient permissions to access private-model';
  expect(productionLimit(message)).toBe('unavailable');
  const payload = toSsePayload(Error(message));
  expect(payload).toMatchObject({ code: 'ENGINE_UNAVAILABLE', userMsg: limitAdvice.unavailable });
  expect(JSON.stringify(payload)).not.toContain('private-model');
});

it('distinguishes a missing scope from exhausted quota on the same HTTP status', () => {
  expect(detectQuotaError('openai', 403, 'insufficient_scope')).toBe('auth_failed');
  expect(detectQuotaError('openai', 403, 'not enough privileges')).toBe('auth_failed');
  const refused = 'not enough permissions to view credits';
  expect(detectQuotaError('openai', 403, refused)).toBe('auth_failed');
  expect(toSsePayload(Error(refused)).code).toBe('ENGINE_UNAVAILABLE');
  expect(productionLimit('no credits')).toBe('quota');
  expect(detectQuotaError('openai', 403, 'insufficient_quota')).toBe('exhausted');
  expect(detectQuotaError('openai', 401, 'Token quota exhausted')).toBe('exhausted');
});

it('checks structured provider permission codes before suggesting a retry', () => {
  expect(productionLimit({ status: 429, error: { code: 'insufficient_permissions' } })).toBe('unavailable');
  expect(productionLimit({ code: 'permission_denied' })).toBe('unavailable');
  expect(productionLimit({ error: { message: '模型访问权限不足' } })).toBe('unavailable');
  expect(productionLimit({ code: 'budget_exceeded', error: { code: 'permission_denied' } })).toBe('budget');
});

it('preserves normal project denials and explicit balance failures', () => {
  expect(failureReasonFromResponse(403, { message: '没有编辑权限' })).toBe('没有编辑权限');
  expect(productionLimit('Account balance not enough')).toBe('quota');
  expect(productionLimit('insufficient credits')).toBe('quota');
  expect(productionLimit('credits insufficient')).toBe('quota');
  expect(productionLimit('not enough quota')).toBe('quota');
});
