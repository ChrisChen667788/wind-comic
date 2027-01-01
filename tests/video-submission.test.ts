import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { SeedanceArkService } from '@/services/seedance-ark.service';
import { clearVideoProviders, registerVideoProvider } from '@/lib/video-providers/registry';
import { withVideoPlugin } from '@/lib/plugin-chain-router';
import { clearProviderHealth } from '@/lib/provider-health-cache';
import {
  assertNoPendingVideo,
  markVideoReviewed,
  submitVideoOnce,
  videoReceipts,
} from '@/lib/repos/video-submission-repo';
import { SubmissionPending, canReviewSubmission } from '@/lib/video-submission';
import { toSsePayload } from '@/lib/pipeline-error';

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
  vi.unstubAllGlobals();
});
const scope = () => ({ projectId: randomUUID(), shot: 1, run: randomUUID() });
function register() {
  registerVideoProvider({
    id: 'seedance-ark',
    name: 'fixture',
    priority: 1,
    available: () => true,
    supportsImage2Video: true,
    supportsText2Video: true,
    maxDurationSec: 15,
    supportsLastFrame: false,
    supportsSubjectReference: true,
    async generate({ prompt }) {
      const r = await new SeedanceArkService({ SEEDANCE_ARK_API_KEY: 'fixture' }).generateVideo(prompt, {
        pollMs: 1,
        maxPolls: 1,
      });
      return { provider: 'seedance-ark', videoUrl: r.videoUrl, upstreamId: r.taskId };
    },
  });
}
it.each(['submit', 'poll', 'malformed', 'server-error'])(
  'does not resubmit after ambiguous %s failure',
  async (when) => {
    const s = scope(),
      legacy = vi.fn(async () => 'legacy');
    let posts = 0,
      acceptedBeforePoll = false;
    const send = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === 'POST') {
        posts++;
        if (when === 'submit') throw Error('lost connection');
        if (when === 'malformed') return new Response('not-json');
        if (when === 'server-error') return new Response('{}', { status: 502 });
        return Response.json({ id: 'private-upstream-task' });
      }
      acceptedBeforePoll = (await videoReceipts(s.projectId))[0]?.status === 'accepted';
      throw Error('network offline');
    });
    vi.stubGlobal('fetch', send);
    register();
    const run = (current = s) =>
      withVideoPlugin({ prompt: 'private-prompt' }, legacy, undefined, undefined, current);
    const error = await run().catch((e) => e);
    expect(error).toBeInstanceOf(SubmissionPending);
    expect(toSsePayload(error)).toMatchObject({
      terminal: true,
      retryable: false,
      code: 'VIDEO_SUBMISSION_PENDING',
    });
    const rows = await videoReceipts(s.projectId);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('uncertain');
    expect(rows[0].id).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(rows)).not.toMatch(/private-|fixture|https?:/);
    if (when === 'poll') {
      expect(acceptedBeforePoll).toBe(true);
      expect(rows[0].receipt_digest).toHaveLength(64);
      expect(rows[0].accepted_at).toBeTruthy();
    } else expect(rows[0].accepted_at).toBeNull();
    await expect(run()).rejects.toBeInstanceOf(SubmissionPending);
    clearVideoProviders();
    await expect(run({ ...s, run: randomUUID() })).rejects.toBeInstanceOf(SubmissionPending);
    expect(legacy).not.toHaveBeenCalled();
    expect(posts).toBe(1);
    expect(await markVideoReviewed('foreign', rows[0].id, rows[0].updated_at)).toBe(false);
    expect(await markVideoReviewed(s.projectId, rows[0].id, 'stale')).toBe(false);
    expect(await markVideoReviewed(s.projectId, rows[0].id, rows[0].updated_at)).toBe(true);
    expect(await markVideoReviewed(s.projectId, rows[0].id, rows[0].updated_at)).toBe(false);
    await expect(assertNoPendingVideo(s)).rejects.toBeInstanceOf(SubmissionPending);
    await expect(assertNoPendingVideo({ ...s, run: randomUUID() })).resolves.toBeUndefined();
  },
);

it('allows proven rejection to reach the next provider without inventing acceptance', async () => {
  register();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ error: { message: 'balance not enough' } }, { status: 429 })),
  );
  const s = scope();
  expect(await withVideoPlugin({ prompt: 'x' }, async () => 'legacy', undefined, undefined, s)).toBe(
    'legacy',
  );
  const rows = await videoReceipts(s.projectId);
  expect(rows[0]).toMatchObject({ status: 'rejected', accepted_at: null, receipt_digest: null });
});

it('separates upstream success from dispatch of the same queued operation', async () => {
  register();
  const s = scope();
  const replies = [
    { id: 'private-task' },
    { status: 'succeeded', content: { video_url: 'https://example.invalid/result' } },
  ];
  const send = vi.fn(async () => Response.json(replies.shift()));
  vi.stubGlobal('fetch', send);
  const action = () => withVideoPlugin({ prompt: 'x' }, async () => 'legacy', undefined, undefined, s);
  expect(await action()).toBe('https://example.invalid/result');
  const [first] = await videoReceipts(s.projectId);
  expect(first.status).toBe('finished');
  expect(first.accepted_at).toBeTruthy();
  expect(canReviewSubmission(first)).toBe(false);
  await expect(action()).rejects.toBeInstanceOf(SubmissionPending);
  expect(send).toHaveBeenCalledTimes(2);
});

it('claims the project and shot before any provider I/O even when a distinct run is started', async () => {
  const s = scope();
  let release!: () => void;
  const wait = new Promise<void>((r) => {
    release = r;
  });
  let ready!: () => void;
  const started = new Promise<void>((r) => {
    ready = r;
  });
  const generate = vi.fn(async () => {
    ready();
    await wait;
    return { provider: 'demo', videoUrl: 'https://example.invalid/result' };
  });
  const a = submitVideoOnce(s, 'private-plugin', 0, generate);
  await started;
  const [ticket] = await videoReceipts(s.projectId);
  expect(ticket.status).toBe('sending');
  expect(canReviewSubmission(ticket)).toBe(false);
  expect(canReviewSubmission(ticket, Date.parse(ticket.updated_at) + 31 * 60_000)).toBe(true);
  expect(await markVideoReviewed(s.projectId, ticket.id, ticket.updated_at)).toBe(false);
  await expect(submitVideoOnce({ ...s, run: randomUUID() }, 'other', 0, generate)).rejects.toBeInstanceOf(
    SubmissionPending,
  );
  release();
  await a;
  expect(generate).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(await videoReceipts(s.projectId))).not.toContain('private-plugin');
});

it.each(['lost', 'refused', 'poll'])(
  'limits the reference retry to a rejected create request (%s)',
  async (when) => {
    const s = scope();
    let posts = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        if (init.method === 'POST') {
          posts++;
          if (when === 'lost') throw Error('PrivacyInformation connection lost');
          if (when === 'refused' && posts === 1)
            return Response.json({ error: { code: 'PrivacyInformation' } }, { status: 400 });
          return Response.json({ id: 'test-task' });
        }
        if (when === 'poll') throw Error('PrivacyInformation connection lost');
        return Response.json({
          status: 'succeeded',
          content: { video_url: 'https://example.invalid/result' },
        });
      }),
    );
    const task = submitVideoOnce(s, 'seedance-ark', 0, async () => {
      const r = await new SeedanceArkService({ SEEDANCE_ARK_API_KEY: 'fixture' }).generateVideo('test', {
        subjects: [{ imageUrl: 'https://example.invalid/reference' }],
        maxPolls: 1,
        pollMs: 1,
      });
      return { provider: 'seedance-ark', videoUrl: r.videoUrl, upstreamId: r.taskId };
    });
    if (when === 'refused')
      await expect(task).resolves.toMatchObject({ videoUrl: 'https://example.invalid/result' });
    else await expect(task).rejects.toBeInstanceOf(SubmissionPending);
    expect(posts).toBe(when === 'refused' ? 2 : 1);
    expect((await videoReceipts(s.projectId))[0].status).toBe(when === 'refused' ? 'finished' : 'uncertain');
  },
);

it('protects a plugin reporting a lost connection without providing a task ID', async () => {
  const s = scope();
  await expect(
    submitVideoOnce(s, 'other', 0, async () => {
      throw Error('connection lost');
    }),
  ).rejects.toBeInstanceOf(SubmissionPending);
  expect((await videoReceipts(s.projectId))[0]).toMatchObject({ status: 'uncertain', accepted_at: null });
});

it.each(['legacy', 'retry-a', 'retry-b'])(
  'blocks fallback and replay after ambiguous %s send',
  async (phase) => {
    const { HybridOrchestrator } = await import('@/services/hybrid-orchestrator');
    vi.stubEnv('PLUGIN_CHAIN_MODE', 'off');
    vi.stubEnv('TASK_BUDGET_CNY', '0');
    const original = setTimeout;
    const timers = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation(((fn: any, ms: number, ...args: any[]) =>
        original(fn, ms === 20000 ? 1 : ms, ...args)) as typeof setTimeout);
    try {
      const s = scope();
      const orch = new HybridOrchestrator();
      orch.setProjectId(s.projectId);
      const fail = async () => {
        throw Error('network disconnected');
      };
      const refuse = async () => {
        throw Error('invalid input');
      };
      const gen = vi.fn(phase === 'legacy' ? fail : refuse);
      if (phase === 'retry-a') gen.mockImplementationOnce(refuse).mockImplementation(fail);
      const t2v = vi.fn(fail);
      Object.assign(orch, {
        veoService: { generateVideo: gen, generateVideoFromText: t2v },
        minimaxService: null,
        klingService: null,
        happyhorseService: null,
      });
      const run = () =>
        orch.runVideoProducer(
          [{ shotNumber: 1, imageUrl: 'https://example.invalid/board.png', prompt: '雨' }] as any,
          'veo',
          [],
          [],
          {
            title: '夜',
            shots: [{ shotNumber: 1, sceneDescription: '夜', characters: [], action: '雨', duration: 5 }],
          } as any,
          s.run,
        );
      await expect(run()).rejects.toBeInstanceOf(SubmissionPending);
      await expect(run()).rejects.toBeInstanceOf(SubmissionPending);
      expect(gen).toHaveBeenCalledTimes(phase === 'legacy' ? 1 : 2);
      expect(t2v).toHaveBeenCalledTimes(phase === 'retry-b' ? 1 : 0);
      const rows = await videoReceipts(s.projectId);
      expect(rows[0]).toMatchObject({ status: 'uncertain', accepted_at: null });
      expect(rows).toHaveLength(phase === 'legacy' ? 1 : phase === 'retry-a' ? 2 : 3);
    } finally {
      timers.mockRestore();
    }
  },
  15000,
);

it.each(['local', 'fetch', 'gateway', 'conflict', 'truncated'] as const)(
  'stops plugin fallback after an inconclusive %s response',
  async (problem) => {
    const s = scope();
    const legacy = vi.fn(async () => 'legacy');
    const generate = vi.fn(async () => {
      if (problem === 'fetch') throw new TypeError('Failed to fetch');
      if (problem === 'gateway') throw Object.assign(new Error('upstream unavailable'), { response: { status: 502 } });
      if (problem === 'conflict') throw { status: 409 };
      if (problem === 'truncated') throw new SyntaxError('Unexpected end of JSON input');
      return { provider: 'fixture', videoUrl: '/api/serve-file?key=synthetic', upstreamId: 'private-task' };
    });
    registerVideoProvider({
      id: 'fixture', name: 'fixture', priority: 1, available: () => true,
      supportsImage2Video: true, supportsText2Video: true, maxDurationSec: 15,
      supportsLastFrame: false, supportsSubjectReference: false, generate,
    });
    const start = (run: string) => withVideoPlugin({ prompt: 'x' }, legacy, undefined, undefined, { ...s, run });
    const outcome = await start(s.run).catch((err: unknown) => err);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(legacy).not.toHaveBeenCalled();
    expect(outcome).toBeInstanceOf(SubmissionPending);
    const rows = await videoReceipts(s.projectId);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('uncertain');
    if (problem === 'local') expect(rows[0].receipt_digest).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(rows)).not.toMatch(/private-task|synthetic/);
    await expect(start(randomUUID())).rejects.toBeInstanceOf(SubmissionPending);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(legacy).not.toHaveBeenCalled();
  },
);

it('retains local file responses on the internal legacy path', async () => {
  const s = scope();
  const local = { provider: 'legacy', videoUrl: '/api/serve-file?key=synthetic' };
  await expect(submitVideoOnce(s, local.provider, 'legacy', async () => local)).resolves.toEqual(local);
  expect((await videoReceipts(s.projectId))[0].status).toBe('finished');
});

it('recognizes a nested transport error while preserving explicit plugin refusals', async () => {
  const nested = scope();
  await expect(submitVideoOnce(nested, 'fixture', 0, async () => {
    throw Object.assign(new Error('request failed'), { cause: { code: 'UND_ERR_SOCKET' } });
  })).rejects.toBeInstanceOf(SubmissionPending);
  const refused = scope();
  const rejection = { response: { status: 422 }, message: 'invalid input' };
  await expect(submitVideoOnce(refused, 'fixture', 0, async () => { throw rejection; })).rejects.toBe(rejection);
  expect((await videoReceipts(refused.projectId))[0].status).toBe('rejected');
  await expect(assertNoPendingVideo(refused)).resolves.toBeUndefined();
});
