import { randomUUID } from 'node:crypto';
import { it, expect, vi } from 'vitest';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { GET, PATCH } from '@/app/api/projects/[id]/video-control/route';
import { setVideoPause, videoControl, estimateOpenVideo } from '@/lib/repos/video-control-repo';
import {
  acceptedVideoRequest,
  checkVideoRequest,
  submitVideoOnce,
  videoReceipts,
} from '@/lib/repos/video-submission-repo';
import { SubmissionPaused, SubmissionPending } from '@/lib/video-submission';
import {
  claimNextJob,
  enqueuePipelineJob,
  parkVideoJob,
  getPipelineJob,
  completeJob,
} from '@/lib/repos/pipeline-job-repo';
import { deleteProjectCascade } from '@/lib/repos/project-repo';

function fixture() {
  const id = randomUUID(),
    user = randomUUID(),
    other = randomUUID();
  for (const who of [user, other])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','member','member',?)",
    ).run(who, who + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'test','active',?,?)",
  ).run(id, user, now(), now());
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'editor',?)",
  ).run(randomUUID(), id, other, now());
  const ctx = { params: Promise.resolve({ id }) };
  const request = (body?: object, who = user) => {
    const token = signToken(
      db.prepare('SELECT * FROM users WHERE id=?').get(who) as Parameters<typeof signToken>[0],
    );
    return new Request('http://localhost/api/projects/' + id + '/video-control', {
      method: body ? 'PATCH' : 'GET',
      headers: { authorization: 'Bearer ' + token },
      body: body ? JSON.stringify(body) : undefined,
    });
  };
  return { id, user, other, ctx, request, scope: { projectId: id, shot: 3, run: randomUUID(), seconds: 5 } };
}
it('restricts writes to the current owner and rejects stale or duplicate changes', async () => {
  const { id, user, other, ctx, request } = fixture();
  expect((await GET(request(undefined, other), ctx)).status).toBe(403);
  const pause = { paused: true, revision: 0 };
  expect((await PATCH(request(pause, other), ctx)).status).toBe(403);
  expect(await setVideoPause(id, other, true, 0)).toBe(false);
  expect((await PATCH(request({ paused: 'false', revision: 0 }), ctx)).status).toBe(400);
  const attempts = await Promise.all([PATCH(request(pause), ctx), PATCH(request(pause), ctx)]);
  expect(attempts.map((x) => x.status).sort()).toEqual([200, 409]);
  expect(await videoControl(id)).toMatchObject({ paused: true, revision: 1 });
  expect(await setVideoPause(id, user, false, 0)).toBe(false);
  expect(await setVideoPause(id, user, false, 1)).toBe(true);
  expect(await setVideoPause(id, user, true, 0)).toBe(false);
  expect(await deleteProjectCascade(id, user)).toBe(true);
  expect(await videoControl(id)).toMatchObject({ paused: false, revision: 0 });
});
it('stops new work, retains late results and never converts manual notes into proof of a refund', async () => {
  const { id, user, scope, ctx, request } = fixture();
  const submit = vi.fn(async () => ({ provider: 'veo', videoUrl: 'https://example.invalid/retry.mp4' }));
  await submitVideoOnce(scope, 'veo', 0, async () => {
    await acceptedVideoRequest('private-id');
    expect(await setVideoPause(id, user, true, 0)).toBe(true);
    const page = await videoControl(id);
    expect(page).toMatchObject({ paused: true, total: 1, estimate: 1.5, unknown: 0 });
    expect(JSON.stringify(page)).not.toContain('private-id');
    for (const phase of [1, 'legacy', 'retry-a', 'retry-b'] as const)
      await expect(submitVideoOnce({ ...scope, shot: 9 }, 'veo', phase, submit)).rejects.toBeInstanceOf(
        SubmissionPaused,
      );
    expect(submit).not.toHaveBeenCalled();
    const row = page.rows[0];
    const change = async (note: string, checked = true, updated = row.updated_at) =>
      (await PATCH(request({ id: row.id, note, updated, checked }), ctx)).status;
    expect(await change('requested', false)).toBe(400);
    expect(await change('confirmed')).toBe(409);
    expect(await change('requested', true, 'stale')).toBe(409);
    expect(await change('requested')).toBe(200);
    expect(await change('requested')).toBe(409);
    expect(await change('confirmed')).toBe(200);
    expect((await videoReceipts(id))[0].status).toBe('accepted');
    return {
      videoUrl: 'https://example.invalid/video.mp4',
      provider: 'veo',
      upstreamId: 'private-id',
      billingReceipt: { currency: 'CNY', taskId: 'private-id', amount: 1.23, final: true },
    };
  });
  expect(await videoControl(id)).toMatchObject({
    total: 0,
    estimate: null,
    rows: [{ cancellation: 'confirmed', status: 'finished' }],
  });
  expect((await videoReceipts(id))[0].cost).toEqual({ cny: 1.23, source: 'receipt' });
  expect(await setVideoPause(id, user, false, 1)).toBe(true);
  await expect(submitVideoOnce(scope, 'veo', 0, submit)).rejects.toBeInstanceOf(SubmissionPending);
  expect(submit).not.toHaveBeenCalled();
  await submitVideoOnce({ ...scope, shot: 9 }, 'veo', 0, submit);
  expect(submit).toHaveBeenCalledTimes(1);
});
it('rechecks immediately before Seedance submission and excludes unknown amounts from totals', async () => {
  const { id, user, scope } = fixture();
  const result = submitVideoOnce({ ...scope, seconds: undefined }, 'veo', 0, async () => {
    expect(await videoControl(id)).toMatchObject({ total: 1, unknown: 1, estimate: null });
    await setVideoPause(id, user, true, 0);
    await checkVideoRequest();
    throw Error('must stop before HTTP');
  });
  await expect(result).rejects.toBeInstanceOf(SubmissionPaused);
  expect((await videoReceipts(id))[0].status).toBe('rejected');
  expect(estimateOpenVideo('veo', Infinity)).toBeNull();
  expect(estimateOpenVideo('veo', -1)).toBeNull();
});
it('keeps a paused queue out of worker claims without blocking other projects, then resumes the original job', async () => {
  const { id, user } = fixture();
  const start = (projectId: string) =>
    enqueuePipelineJob({ type: 'create', projectId, userId: user, payload: { videoRunId: 'original' } });
  const a = await start(id);
  expect((await claimNextJob())?.id).toBe(a.id);
  await setVideoPause(id, user, true, 0);
  expect(await parkVideoJob(a.id, 1)).toBe(true);
  const b = await start(randomUUID());
  expect((await claimNextJob())?.id).toBe(b.id);
  await completeJob(b.id);
  expect(await claimNextJob()).toBeNull();
  expect(await getPipelineJob(a.id)).toMatchObject({ step: 'video-paused', state: 'queued', attempts: 1 });
  await setVideoPause(id, user, false, 1);
  expect(await claimNextJob()).toMatchObject({
    id: a.id,
    attempts: 2,
    step: 'video',
    payload: { videoRunId: 'original' },
  });
  expect(await parkVideoJob(a.id, 1)).toBe(false);
  await completeJob(a.id);
});

it('stops the real orchestrator before legacy fallback, even for a stage rerun without a run id', async () => {
  const { id, user } = fixture();
  const network = vi.fn(async () => {
    throw Error('unexpected network');
  });
  vi.stubGlobal('fetch', network);
  vi.stubEnv('MOCK_ENGINES', '0');
  vi.stubEnv('PLUGIN_CHAIN_MODE', 'off');
  vi.stubEnv('TASK_BUDGET_CNY', '0');
  try {
    const { HybridOrchestrator } = await import('@/services/hybrid-orchestrator');
    const producer = new HybridOrchestrator();
    producer.setProjectId(id);
    const order = vi.fn(async () => {
      throw Error('unexpected order');
    });
    Object.assign(producer, {
      veoService: { generateVideo: order, generateVideoFromText: order },
      minimaxService: null,
      klingService: null,
      happyhorseService: null,
    });
    await setVideoPause(id, user, true, 0);
    const shots = [1, 2, 3].map((shotNumber) => ({
      shotNumber,
      sceneDescription: '小雨',
      characters: [],
      action: '小雨',
      duration: 5,
    }));
    const boards = shots.map((shot) => ({
      ...shot,
      imageUrl: 'https://example.invalid/board.png',
      prompt: '小雨',
    }));
    const run = () => producer.runVideoProducer(boards as any, 'veo', [], [], { title: '雨', shots } as any);
    await expect(run()).rejects.toBeInstanceOf(SubmissionPaused);
    expect(order).not.toHaveBeenCalled();
    expect(await videoReceipts(id)).toEqual([]);
    expect(network).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
}, 20000);

it('parks a running worker without marking it done, picks another job and resumes with its original video run', async () => {
  const { id, user } = fixture();
  // Exercise dispatch as a funded fixture owner. A free account stops at the
  // budget check before the stubbed pipeline can emit its pause event.
  db.prepare("UPDATE users SET subscription_tier='pro' WHERE id=?").run(user);
  const pipeline = await import('@/lib/create-pipeline');
  const worker = await import('@/lib/pipeline-worker');
  const runs: Array<[string, boolean, string | undefined]> = [];
  const other = randomUUID();
  const spy = vi.spyOn(pipeline, 'runCreatePipeline').mockImplementation(async (input, emit, opts) => {
    runs.push([input.projectId, !!opts?.resume, input.videoRunId]);
    if (input.projectId === id && !opts?.resume) {
      await setVideoPause(id, user, true, 0);
      emit('error', { code: 'VIDEO_SUBMISSION_PAUSED', message: '暂停' });
    }
  });
  const state = globalThis as typeof globalThis & {
    __qfmjPipelineWorker?: { timer: ReturnType<typeof setInterval> };
  };
  const ownWorker = !state.__qfmjPipelineWorker;
  try {
    const enqueue = (projectId: string) =>
      enqueuePipelineJob({
        type: 'create',
        userId: user,
        projectId,
        payload: { idea: '草稿', projectId, videoRunId: 'original' },
      });
    const a = await enqueue(id);
    worker.ensurePipelineWorker();
    await vi.waitFor(
      async () =>
        expect(await getPipelineJob(a.id)).toMatchObject({
          state: 'queued',
          attempts: 1,
          step: 'video-paused',
          lastError: '',
        }),
      { timeout: 10000 },
    );
    const b = await enqueue(other);
    await vi.waitFor(async () => expect((await getPipelineJob(b.id))?.state).toBe('done'), {
      timeout: 10000,
    });
    expect(runs).toEqual([
      [id, false, 'original'],
      [other, false, 'original'],
    ]);
    expect(await setVideoPause(id, user, false, 1)).toBe(true);
    await vi.waitFor(
      async () => expect(await getPipelineJob(a.id)).toMatchObject({ state: 'done', attempts: 2 }),
      { timeout: 10000 },
    );
    expect(runs).toEqual([
      [id, false, 'original'],
      [other, false, 'original'],
      [id, true, 'original'],
    ]);
  } finally {
    if (ownWorker && state.__qfmjPipelineWorker) {
      clearInterval(state.__qfmjPipelineWorker.timer);
      delete state.__qfmjPipelineWorker;
    }
    spy.mockRestore();
  }
}, 40000);

it('keeps costs project-wide while paging pending and late cancellation records', async () => {
  const { id, user, ctx, request } = fixture();
  const insert = db.prepare(
    `INSERT INTO project_video_submissions
     (id, run_digest, project_id, shot_number, provider, status, submitted_at, updated_at, cancellation, estimate_cny)
     VALUES (?, ?, ?, ?, 'veo', ?, ?, ?, ?, ?)`,
  );
  const at = now();
  for (let i = 202; i > 0; i--) {
    const key = i.toString(16).padStart(64, '0');
    insert.run(key, key, id, i, i === 202 ? 'finished' : 'accepted', at, at,
      i === 202 ? 'confirmed' : null, i === 201 ? null : 0.5);
  }
  const first = await (await GET(request(), ctx)).json();
  expect(first.rows).toHaveLength(200);
  expect(first).toMatchObject({ total: 201, estimate: 100, unknown: 1, hasMore: true });
  const req = request();
  const read = async () => (await GET(new Request(req.url + '?page=2', { headers: req.headers }), ctx)).json();
  const second = await read();
  expect(second).toMatchObject({ total: 201, estimate: 100, unknown: 1, hasMore: false });
  expect(second.rows.map((r: { shot_number: number }) => r.shot_number)).toEqual([201, 202]);
  const note = { id: second.rows[0].id, updated: at, checked: true, note: 'requested' };
  expect((await PATCH(request(note), ctx)).status).toBe(200);
  expect((await read()).rows[0].cancellation).toBe('requested');
  expect(await deleteProjectCascade(id, user)).toBe(true);
});

it('rejects invalid or ambiguous page offsets and still checks ownership first', async () => {
  const { user, other, id, ctx, request } = fixture();
  const page = (suffix: string, who = user) => {
    const req = request(undefined, who);
    return GET(new Request(req.url + '?page=' + suffix, { headers: req.headers }), ctx);
  };
  for (const value of ['0', '', '-2', '1.5', '2x', '1&page=2', '9007199254740991']) {
    expect((await page(value)).status).toBe(400);
  }
  expect((await page('0', other)).status).toBe(403);
  expect(await deleteProjectCascade(id, user)).toBe(true);
});
