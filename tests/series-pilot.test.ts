import { it, expect, vi, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { GET as progress } from '@/app/api/series/[id]/recovery/route';
import { POST } from '@/app/api/series/[id]/generate/route';
import { GET } from '@/app/api/series/[id]/route';
import { PATCH } from '@/app/api/series/[id]/pilot/route';
import { deleteProjectCascade } from '@/lib/repos/project-repo';
import { upsertAsset } from '@/lib/repos/asset-repo';
import { pipelineCostForBudget } from '@/lib/mock-cost';
const spy = vi.hoisted(() => ({
  budget: vi.fn(async (_params: unknown) => ({ allow: true, guard: { message: '' } })),
  queue: vi.fn(async (_v: unknown) => {}),
  run: vi.fn(async (_v: unknown, _emit: (name: string, body: object) => void) => {}),
}));
vi.mock('@/lib/budget-enforce', () => ({ assertBudget: spy.budget }));
vi.mock('@/lib/pipeline-worker', () => ({ ensurePipelineWorker: vi.fn() }));
vi.mock('@/lib/repos/pipeline-job-repo', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  enqueuePipelineJob: spy.queue,
}));
vi.mock('@/lib/create-pipeline', () => ({ runCreatePipeline: spy.run }));
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});
function setup() {
  vi.stubEnv('PIPELINE_QUEUE', '1');
  const user = randomUUID(),
    id = randomUUID();
  const ctx = { params: Promise.resolve({ id }) };
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','director','member',?)",
  ).run(user, user + '@example.invalid', now());
  const [a, b, c] = [1, 2, 3].map((n) => {
    const project = randomUUID();
    db.prepare(
      "INSERT INTO projects(id,user_id,title,status,created_at,updated_at,series_id,episode_number) VALUES(?,?,?,'draft',?,?,?,?)",
    ).run(project, user, '第' + n + '集', now(), now(), id, n);
    return project;
  });
  function req(method: string, body?: unknown, actor: string = user) {
    return new Request('http://localhost/series', {
      method,
      headers: actor ? { authorization: 'Bearer ' + signToken({ id: actor, role: 'user' }) } : {},
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  }
  const start = (body: unknown, actor?: string) => POST(req('POST', body, actor), ctx);
  const show = async () => (await GET(req('GET'), ctx)).json();
  const decide = (s: { attempt: string; cut: string }, decision = 'approve', actor?: string) =>
    PATCH(req('PATCH', { attempt: s.attempt, cut: s.cut, decision }, actor), ctx);
  const status = (project: string, value: string) =>
    db.prepare('UPDATE projects SET status=? WHERE id=?').run(value, project);
  const finish = async (attempt: string, key = 'cut') => {
    await upsertAsset({
      projectId: a,
      type: 'pilot_video',
      name: 'trial',
      data: { pilotAttempt: attempt },
      mediaUrls: ['/api/serve-file?key=' + key],
    });
    status(a, 'draft');
    return (await show()).pilot;
  };
  const inspect = (project: string, actor = user) =>
    progress(
      new Request('http://localhost/?project=' + project, { headers: req('GET', undefined, actor).headers }),
      ctx,
    );
  return { a, b, c, user, start, show, decide, status, finish, inspect };
}
it('starts just the first pending episode and prevents stale or forced generation until an explicit decision', async () => {
  const { a, b, start, show, decide, finish } = setup();
  expect((await show()).trial.project).toBe(a);
  for (const body of [{ pilot: b }, { pilot: a, force: true }, { pilot: null }, { previous: 'stale' }, '{'])
    expect((await start(body)).status).toBeGreaterThanOrEqual(400);
  expect(spy.budget).not.toHaveBeenCalled();
  const runs = await Promise.all([start({ pilot: a }), start({ pilot: a })]);
  expect(runs.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(spy.queue).toHaveBeenCalledTimes(1);
  const { pilot } = await show();
  expect(pilot.phase).toBe('running');
  expect(spy.queue).toHaveBeenCalledWith(
    expect.objectContaining({
      projectId: a,
      payload: expect.objectContaining({ pilotAttempt: pilot.attempt }),
    }),
  );
  expect(spy.budget).toHaveBeenCalledWith(
    expect.objectContaining({ pendingCostCny: pipelineCostForBudget({ videoShots: 0 }) }),
  );
  spy.budget.mockClear();
  expect((await start({ force: true })).status).toBe(409);
  const cut = await finish(pilot.attempt);
  expect(cut.phase).toBe('review');
  expect((await start({})).status).toBe(409);
  expect((await decide(cut, 'approve', '')).status).toBe(401);
  expect((await decide(cut, 'approve', 'other')).status).toBe(404);
  expect((await decide(cut, 'wrong')).status).toBe(400);
  const otherCut = await finish(pilot.attempt, 'changed');
  expect((await decide(cut)).status).toBe(409);
  expect((await decide(otherCut, 'reject')).status).toBe(200);
  expect((await decide(otherCut)).status).toBe(409);
  expect((await show()).pilot.phase).toBe('rejected');
  expect((await start({ force: true })).status).toBe(409);
  expect((await start({ pilot: a })).status).toBe(409);
  expect(spy.budget).not.toHaveBeenCalled();
  expect(spy.queue).toHaveBeenCalledTimes(1);
  expect((await start({ pilot: a, previous: pilot.attempt })).status).toBe(200);
  const next = (await show()).pilot;
  expect(next.attempt).not.toBe(pilot.attempt);
  expect((await finish(pilot.attempt)).phase).toBe('retry');
  const newer = await finish(next.attempt);
  expect((await decide(otherCut)).status).toBe(409);
  expect((await decide(newer)).status).toBe(200);
  expect(spy.queue).toHaveBeenCalledTimes(2);
  expect((await show()).pilot.phase).toBe('approved');
  expect((await (await start({})).json()).started).toBe(3);
  expect(spy.queue).toHaveBeenCalledTimes(5);
});
it('binds approval to the exact membership and ordering of the batch', async () => {
  const { a, b, c, user, start, decide, finish, show } = setup();
  await start({ pilot: a });
  const cut = await finish((await show()).pilot.attempt);
  expect((await decide(cut)).status).toBe(200);
  db.prepare('UPDATE projects SET episode_number=5 WHERE id=?').run(c);
  expect((await show()).pilot.phase).toBe('changed');
  expect((await start({})).status).toBe(409);
  expect(await deleteProjectCascade(a, user)).toBe(true);
  expect((await show()).trial.project).toBe(b);
  expect((await start({ force: true })).status).toBe(409);
  expect(spy.queue).toHaveBeenCalledTimes(1);
});
it('budget rejection and unauthorised requests do not lock an untouched series or enqueue jobs', async () => {
  const { a, start, show } = setup();
  expect((await start({ pilot: a }, 'other')).status).toBe(404);
  spy.budget.mockResolvedValueOnce({ allow: false, guard: { message: 'budget' } });
  expect((await start({ pilot: a })).status).toBe(402);
  expect((await show()).pilot).toBeNull();
  expect(spy.queue).not.toHaveBeenCalled();
});
it('keeps later jobs paused after a queue insertion error', async () => {
  const { a, start, show } = setup();
  spy.queue.mockRejectedValueOnce(Error('test'));
  const r = await (await start({ pilot: a })).json();
  expect(r.started).toBe(0);
  expect((await show()).pilot.phase).toBe('retry');
  expect((await start({})).status).toBe(409);
  expect(spy.queue).toHaveBeenCalledTimes(1);
});
it('blocks all other inline calls after pilot failure', async () => {
  const { a, start, show } = setup();
  vi.stubEnv('PIPELINE_QUEUE', '0');
  spy.run.mockImplementationOnce(async (_, emit) => emit('error', { message: 'test' }));
  const r = await (await start({ pilot: a })).json();
  expect(r.started).toBe(1);
  await vi.waitFor(async () => expect((await show()).pilot.phase).toBe('retry'));
  expect((await start({ force: true })).status).toBe(409);
  expect(spy.run).toHaveBeenCalledTimes(1);
  expect(spy.run).toHaveBeenCalledWith(
    expect.objectContaining({ projectId: a, pilotAttempt: expect.any(String) }),
    expect.any(Function),
  );
});
it('does not unlock a season after a previously approved preview was replaced or removed', async () => {
  for (const remove of [false, true]) {
    const { a, start, show, finish, decide } = setup();
    await start({ pilot: a });
    const pilot = await finish((await show()).pilot.attempt);
    expect((await decide(pilot)).status).toBe(200);
    expect((await show()).pilot.phase).toBe('approved');
    if (remove) db.prepare("DELETE FROM project_assets WHERE project_id=? AND type='pilot_video'").run(a);
    else await finish(pilot.attempt, 'replaced');
    spy.budget.mockClear();
    spy.queue.mockClear();
    expect((await show()).pilot.phase).toBe('changed');
    expect((await start({})).status).toBe(409);
    expect((await start({ force: true })).status).toBe(409);
    expect(spy.budget).not.toHaveBeenCalled();
    expect(spy.queue).not.toHaveBeenCalled();
    expect((await start({ pilot: a, previous: pilot.attempt })).status).toBe(200);
  }
});

it('admits only the first two by number and resumes only the deferred one after a fresh preview', async () => {
  const { a, b, c, start, show } = setup();
  vi.stubEnv('MOCK_ENGINES', '0');
  const { batch } = await show();
  expect(batch.unitCents).toBeGreaterThan(0);
  const offer = { revision: batch.revision, ids: [c, a, b], parallel: 1, limitCents: 2 * batch.unitCents };
  const res = await (await start({ batch: offer })).json();
  expect(res).toMatchObject({
    started: 2,
    mode: 'queue',
    concurrency: 1,
    deferred: [c],
    estimateCents: 2 * batch.unitCents,
  });
  expect(spy.queue.mock.calls.map((arg) => (arg[0] as { projectId: string }).projectId)).toEqual([a, b]);
  expect(spy.budget).toHaveBeenCalledWith(
    expect.objectContaining({ pendingCostCny: (2 * batch.unitCents) / 100 }),
  );
  expect((await start({ batch: offer })).status).toBe(409);
  const next = await show();
  expect(next.episodes.map((e: { status: string }) => e.status)).toEqual(['active', 'active', 'draft']);
  const single = await start({ batch: { ...offer, revision: next.batch.revision, ids: [c] } });
  expect((await single.json()).episodes.map((e: { id: string }) => e.id)).toEqual([c]);
  expect(spy.queue).toHaveBeenCalledTimes(3);
});
it('rejects malformed limits, stale pricing, foreign projects and duplicate selection before reserving', async () => {
  const { a, b, start, show } = setup();
  vi.stubEnv('MOCK_ENGINES', '0');
  const { batch } = await show();
  const cap = { revision: batch.revision, ids: [a, b], parallel: 1, limitCents: batch.unitCents };
  for (const patch of [
    { parallel: 2 },
    { parallel: 0 },
    { limitCents: 1.2 },
    { limitCents: -1 },
    { limitCents: '1000' },
    { ids: [a, a] },
    { ids: [] },
    { ids: ['foreign'] },
    { revision: 'old' },
  ]) {
    expect((await start({ batch: { ...cap, ...patch } })).status).toBe(409);
  }
  expect((await start({ batch: { ...cap, limitCents: batch.unitCents - 1 } })).status).toBe(402);
  vi.stubEnv('MOCK_ENGINES', '1');
  expect((await start({ batch: cap })).status).toBe(409);
  expect(spy.budget).not.toHaveBeenCalled();
  expect(spy.queue).not.toHaveBeenCalled();
});
it('can start a zero-cost demo under a zero cap and reports only successful queue writes', async () => {
  const { a, b, start, show } = setup();
  vi.stubEnv('MOCK_ENGINES', '1');
  const { batch } = await show();
  spy.queue.mockRejectedValueOnce(new Error('one write failed'));
  const r = await start({ batch: { revision: batch.revision, ids: [a, b], parallel: 1, limitCents: 0 } });
  const out = await r.json();
  expect(out.started).toBe(1);
  expect(out.failedToQueue).toEqual([a]);
  expect(out.episodes.map((ep: { id: string }) => ep.id)).toEqual([b]);
  expect((await show()).episodes.map((e: { status: string }) => e.status)).toEqual([
    'draft',
    'active',
    'draft',
  ]);
});
it('limits real inline scheduling to the chosen worker count', async () => {
  const { a, b, c, start, show } = setup();
  vi.stubEnv('MOCK_ENGINES', '1');
  vi.stubEnv('PIPELINE_QUEUE', '0');
  vi.stubEnv('SERIES_CONCURRENCY', '3');
  let active = 0,
    peak = 0,
    complete = 0;
  const run = async () => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 30));
    active--;
    complete++;
  };
  spy.run.mockImplementationOnce(run).mockImplementationOnce(run).mockImplementationOnce(run);
  const { batch } = await show();
  expect(batch.parallel).toBe(3);
  const r = await start({ batch: { revision: batch.revision, ids: [a, b, c], parallel: 2, limitCents: 0 } });
  expect(await r.json()).toMatchObject({ concurrency: 2, started: 3, mode: 'inline' });
  await vi.waitFor(() => expect(complete).toBe(3));
  expect(peak).toBe(2);
});

it('reports saved stages without media addresses, old payloads, owner information or provider errors', async () => {
  const { a, b, user, inspect, start, show, status } = setup();
  status(a, 'completed');
  status(b, 'failed');
  await upsertAsset({
    projectId: b,
    type: 'script',
    name: '剧本',
    data: { shots: [{ shotNumber: 1 }, { shotNumber: 2 }] },
  });
  await upsertAsset({
    projectId: b,
    type: 'video',
    name: 'clip',
    shotNumber: 1,
    mediaUrls: ['https://example.invalid/private'],
  });
  const job = randomUUID();
  db.prepare(
    "INSERT INTO pipeline_jobs(id,project_id,user_id,type,state,step,payload,last_error,created_at,updated_at) VALUES(?,?,?,'create','failed','editor','{}','provider error',?,?)",
  ).run(job, b, user, now(), now());
  expect((await inspect(b, '')).status).toBe(401);
  expect((await inspect(b, 'other')).status).toBe(404);
  expect((await inspect('foreign')).status).toBe(404);
  expect((await (await inspect(a)).json()).canResume).toBe(false);
  const info = await (await inspect(b)).json();
  expect(info).toMatchObject({ shots: 2, rendered: 1, queueStage: '剪辑', canResume: true, pending: false });
  expect(info.saved).toContain('视频×1');
  expect(JSON.stringify(info)).not.toMatch(/example.invalid|provider error/);
  db.prepare("UPDATE pipeline_jobs SET state='queued' WHERE id=?").run(job);
  expect((await (await inspect(b)).json()).canResume).toBe(false);
  const { batch } = await show();
  const choice = { parallel: 1, limitCents: batch.unitCents, revision: batch.revision, ids: [b], recover: b };
  expect((await start({ batch: choice })).status).toBe(409);
  expect(spy.queue).not.toHaveBeenCalled();
});
it('only dispatches the chosen failed project with resume enabled in queue mode', async () => {
  const { a, b, c, status, show, start } = setup();
  status(a, 'completed');
  status(b, 'failed');
  status(c, 'failed');
  const { batch } = await show();
  const selected = {
    revision: batch.revision,
    ids: [b],
    parallel: 1,
    limitCents: batch.unitCents,
    recover: b,
  };
  for (const invalid of [{ ids: [a], recover: a }, { ids: [b, c] }, { recover: c }, { recover: 'foreign' }]) {
    expect((await start({ batch: { ...selected, ...invalid } })).status).toBe(409);
  }
  expect((await start({ recover: b })).status).toBe(400);
  expect((await start({ batch: selected, force: true })).status).toBe(409);
  expect(spy.budget).not.toHaveBeenCalled();
  spy.queue.mockRejectedValueOnce(new Error('unavailable'));
  expect((await (await start({ batch: selected })).json()).failedToQueue).toEqual([b]);
  expect((await show()).episodes.map((e: { status: string }) => e.status)).toEqual([
    'completed',
    'failed',
    'failed',
  ]);
  expect((await (await start({ batch: selected })).json()).started).toBe(1);
  expect(spy.queue).toHaveBeenLastCalledWith(
    expect.objectContaining({
      projectId: b,
      payload: expect.objectContaining({ resumeSeriesEpisode: true }),
    }),
  );
  expect((await show()).episodes.map((e: { status: string }) => e.status)).toEqual([
    'completed',
    'active',
    'failed',
  ]);
});
it('sets the pipeline resume option on the first inline attempt and preserves the other failures', async () => {
  const { a, b, c, status, show, start } = setup();
  vi.stubEnv('PIPELINE_QUEUE', '0');
  status(a, 'failed');
  status(b, 'completed');
  status(c, 'failed');
  const { batch } = await show();
  const r = await start({
    batch: { revision: batch.revision, ids: [c], parallel: 1, limitCents: batch.unitCents, recover: c },
  });
  expect((await r.json()).started).toBe(1);
  await vi.waitFor(() =>
    expect(spy.run).toHaveBeenCalledWith(expect.objectContaining({ projectId: c }), expect.any(Function), {
      resume: true,
    }),
  );
  expect(spy.run).toHaveBeenCalledTimes(1);
  expect((await show()).episodes.map((e: { status: string }) => e.status)).toEqual([
    'failed',
    'completed',
    'completed',
  ]);
});
