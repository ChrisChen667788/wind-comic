import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { migrateAttempts, isEngine } from '@/lib/video-migration';
import { db, now } from '@/lib/db';
import { migrationImpact, projectVideoMigration, setVideoMigration } from '@/lib/repos/video-migration-repo';
import { recordCostLog, listCostLogByProject } from '@/lib/repos/cost-log-repo';
import { videoReceipts, submitVideoOnce } from '@/lib/repos/video-submission-repo';
import {
  dispatchVideoGenerate,
  clearVideoProviders,
  registerVideoProvider,
} from '@/lib/video-providers/registry';
import { clearProviderHealth } from '@/lib/provider-health-cache';
import { HybridOrchestrator } from '@/services/hybrid-orchestrator';

const plan = { from: 'veo', to: 'minimax-video' } as const;
const named = (id: string) => id;
const testUrl = 'https://example.invalid/clip';
beforeEach(async () => {
  await import('@/lib/video-providers/builtins');
  clearVideoProviders();
  clearProviderHealth();
  vi.stubEnv('MOCK_ENGINES', '0');
  vi.stubEnv('PLUGIN_CHAIN_MODE', 'primary');
});
afterEach(() => {
  clearVideoProviders();
  clearProviderHealth();
  vi.unstubAllEnvs();
});
function project(user: string) {
  const id = randomUUID();
  db.prepare(
    "INSERT OR IGNORE INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'stub','owner','member',?)",
  ).run(user, user + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)",
  ).run(id, user, id, now(), now());
  return id;
}
async function usage(userId: string, projectId: string) {
  expect(
    await recordCostLog({
      userId,
      projectId,
      engine: 'video-veo',
      costCny: 8,
      metadata: { model: 'original' },
    }),
  ).toBe(true);
}
it('keeps fallback order, excludes legacy aliases and only reorders eligible candidates', () => {
  const original = ['veo', 'kling', 'minimax'];
  expect(migrateAttempts(original, named, plan)).toEqual(['minimax', 'kling']);
  expect(migrateAttempts(original, named, null)).toBe(original);
  expect(
    migrateAttempts(['Minimax-Hailuo-Fast', 'Kling-T2V'], named, { from: 'minimax-video', to: 'veo' }),
  ).toEqual(['Kling-T2V']);
  expect(migrateAttempts(['veo'], named, plan)).toEqual([]);
  expect(isEngine('constructor')).toBe(false);
  expect(isEngine('private-user-name')).toBe(false);
});
it('previews only my affected projects, changes exactly one, and rejects stale actions after undo', async () => {
  const owner = randomUUID(),
    other = randomUUID(),
    a = project(owner),
    b = project(owner),
    foreign = project(other),
    unused = project(owner);
  await usage(owner, a);
  await usage(other, foreign);
  await submitVideoOnce({ projectId: b, run: randomUUID(), shot: 1 }, 'veo', 0, async () => ({
    provider: 'veo',
    videoUrl: testUrl,
  }));
  const old = await listCostLogByProject(a),
    receipts = await videoReceipts(b);
  const impact = await migrationImpact(owner, 'veo');
  expect(impact.map((p) => p.id).sort()).toEqual([a, b].sort());
  expect(await setVideoMigration(owner, foreign, '', 'veo', 'minimax-video')).toBe(false);
  expect(await setVideoMigration(owner, unused, '', 'veo', 'minimax-video')).toBe(false);
  const change = () => setVideoMigration(owner, a, '', 'veo', 'minimax-video');
  expect((await Promise.all([change(), change()])).sort()).toEqual([false, true]);
  expect(await projectVideoMigration(a)).toEqual(plan);
  expect(await projectVideoMigration(b)).toBeNull();
  expect(await projectVideoMigration(foreign)).toBeNull();
  const changed = (await migrationImpact(owner, 'veo')).find((x) => x.id === a)!;
  expect(await setVideoMigration(owner, a, changed.revision, 'veo', null)).toBe(true);
  expect(await projectVideoMigration(a)).toBeNull();
  expect(await change()).toBe(false);
  expect(await listCostLogByProject(a)).toEqual(old);
  expect(await videoReceipts(b)).toEqual(receipts);
});
it('routes real dispatch through the eligible replacement, including inline-frame fallback', async () => {
  const register = (id: string, priority: number) => {
    const generate = vi.fn(async () => ({ provider: id, videoUrl: testUrl }));
    registerVideoProvider({
      id,
      priority,
      generate,
      name: id,
      available: () => true,
      maxDurationSec: 10,
      supportsImage2Video: true,
      supportsText2Video: true,
      supportsLastFrame: false,
      supportsSubjectReference: false,
      acceptsInlineImages: false,
    });
    return generate;
  };
  const retired = register('veo', 1),
    backup = register('kling', 2),
    preferred = register('minimax-video', 3);
  const projectId = randomUUID();
  for (const shot of [1, 2]) {
    const input = { prompt: '树影', ...(shot === 2 ? { firstFrameUrl: 'data:image/png;base64,AA==' } : {}) };
    const out = await dispatchVideoGenerate(input, undefined, undefined, {
      projectId,
      run: randomUUID(),
      shot,
      migration: plan,
    });
    expect(out.result?.provider).toBe('minimax-video');
  }
  expect(preferred).toHaveBeenCalledTimes(2);
  expect(retired).not.toHaveBeenCalled();
  expect(backup).not.toHaveBeenCalled();
});
it('retakes respect a project override even if the caller passed the retired provider', async () => {
  vi.stubEnv('PLUGIN_CHAIN_MODE', 'off');
  const user = randomUUID(),
    id = project(user);
  await usage(user, id);
  expect(await setVideoMigration(user, id, '', 'veo', 'minimax-video')).toBe(true);
  const old = vi.fn(async () => testUrl),
    next = vi.fn(async () => testUrl);
  const orch = new HybridOrchestrator();
  Object.assign(orch, {
    veoService: { generateVideo: old },
    minimaxService: { generateVideo: next },
    klingService: null,
    happyhorseService: null,
  });
  await orch.regenerateShot(
    1,
    { shotNumber: 1, imageUrl: 'https://example.invalid/board.png', prompt: '树影' } as any,
    { projectId: id, videoProvider: 'veo' },
  );
  expect(old).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledTimes(1);
  vi.stubEnv('MOCK_ENGINES', '1');
  expect(await projectVideoMigration(id)).toBeNull();
});

it.each([
  ['veo', 'Veo-T2V', 'Veo'],
  ['minimax-video', 'Minimax-T2V', 'MiniMax'],
  ['minimax-video', 'Minimax-Hailuo-Fast', 'MiniMax'],
  ['kling', 'Kling-T2V', '可灵'],
] as const)('recognizes %s alias %s in the impact preview and replacement order', async (from, alias, label) => {
  const user = randomUUID(), id = project(user);
  const raw = alias.toLowerCase();
  await recordCostLog({ userId: user, projectId: id, engine: 'video-' + raw, costCny: 1 });
  await submitVideoOnce({ projectId: id, run: randomUUID(), shot: 1 }, raw, 'retry-a', async () => ({
    provider: raw, videoUrl: testUrl,
  }));
  expect(await migrationImpact(user, from)).toMatchObject([{ id, receipts: 1, usage: 1 }]);
  expect(await videoReceipts(id)).toMatchObject([{ provider: label }]);
  const candidates = ['plugin', alias, 'other'];
  expect(migrateAttempts(candidates, named, { from, to: 'seedance-ark' })).toEqual(['plugin', 'other']);
  expect(migrateAttempts(candidates, named, { from: 'seedance-ark', to: from })).toEqual([alias, 'plugin', 'other']);
});

it.each(['veo', 'minimax-video'] as const)(
  'keeps retired %s out of text-only rescue when the replacement is unavailable',
  async (from) => {
    const user = randomUUID(), id = project(user);
    await recordCostLog({ userId: user, projectId: id, engine: 'video-' + from, costCny: 1 });
    expect(await setVideoMigration(user, id, '', from, 'seedance-ark')).toBe(true);
    vi.stubEnv('PLUGIN_CHAIN_MODE', 'off');
    vi.stubEnv('TASK_BUDGET_CNY', '0');
    const original = setTimeout;
    const timers = vi.spyOn(globalThis, 'setTimeout').mockImplementation(
      ((fn: any, ms: number, ...args: any[]) => original(fn, ms === 20000 ? 1 : ms, ...args)) as typeof setTimeout,
    );
    try {
      const orch = new HybridOrchestrator();
      orch.setProjectId(id);
      const retired = vi.fn(async () => testUrl + '/retired');
      const rescue = vi.fn(async (frame: string) => {
        if (frame) throw Error('invalid input');
        return testUrl + '/rescue';
      });
      Object.assign(orch, {
        veoService: from === 'veo' ? { generateVideo: retired, generateVideoFromText: retired } : null,
        minimaxService: from === 'minimax-video' ? {
          isVideoAvailable: () => true, generateVideo: retired, generateVideoFast: retired,
        } : null,
        klingService: { generateVideo: rescue },
        happyhorseService: null,
      });
      await orch.runVideoProducer(
        [{ shotNumber: 1, imageUrl: 'https://example.invalid/board.png', prompt: '雨' }] as any,
        'kling', [], [],
        { title: '夜', shots: [{ shotNumber: 1, sceneDescription: '夜', characters: [], action: '雨', duration: 5 }] } as any,
        randomUUID(),
      );
      expect(retired).not.toHaveBeenCalled();
      expect(rescue.mock.calls.some(([frame]) => frame === '')).toBe(true);
      const rows = await videoReceipts(id);
      expect(rows.filter(r => r.status === 'finished')).toMatchObject([{ provider: '可灵' }]);
      expect(rows.every(r => r.provider === '可灵')).toBe(true);
    } finally {
      timers.mockRestore();
    }
  },
  15000,
);
