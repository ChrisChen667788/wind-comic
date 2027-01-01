import { randomUUID } from 'node:crypto';
import { expect, it, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { db, now } from '@/lib/db';
import { enqueuePipelineJob, getPipelineJob } from '@/lib/repos/pipeline-job-repo';
import {
  previewRecovery,
  applyRecovery,
  RecoveryChanged,
  validSelection,
} from '@/lib/repos/batch-recovery-repo';
import { signToken } from '@/app/api/auth/lib';
import { POST } from '@/app/api/pipeline-jobs/recovery/route';
afterEach(() => vi.unstubAllEnvs());

function owner() {
  const userId = randomUUID();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','creator','member',?)",
  ).run(userId, userId + '@example.invalid', now());
  const token = signToken(
    db.prepare('SELECT * FROM users WHERE id=?').get(userId) as Parameters<typeof signToken>[0],
  );
  async function job(state: string, error = '网络异常', type = 'create', projectId = randomUUID()) {
    db.prepare(
      "INSERT OR IGNORE INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'preview','active',?,?)",
    ).run(projectId, userId, now(), now());
    const row = await enqueuePipelineJob({
      userId,
      projectId,
      type,
      payload: { idea: 'private-source', videoProvider: 'veo' },
    });
    db.prepare('UPDATE pipeline_jobs SET state=?,last_error=?,attempts=1 WHERE id=?').run(
      state,
      error,
      row.id,
    );
    return row.id;
  }
  const post = (data: unknown) =>
    POST(
      new NextRequest('http://localhost/api/pipeline-jobs/recovery', {
        method: 'POST',
        body: JSON.stringify(data),
        headers: { authorization: 'Bearer ' + token },
      }),
    );
  return { userId, job, post };
}
it('previews without side effects, prices only ready work, enqueues once under concurrent confirmation', async () => {
  vi.stubEnv('PIPELINE_QUEUE', '0');
  vi.stubEnv('MOCK_ENGINES', '0');
  const { job, post } = owner();
  const ids = [
    await job('done'),
    await job('running'),
    await job('failed'),
    await job('failed', '输入无效'),
    await job('failed', '网络异常', 'voice-retake'),
  ];
  const response = await post({ action: 'preview', ids });
  expect(response.headers.get('cache-control')).toContain('no-store');
  const preview = await response.json();
  expect(JSON.stringify(preview)).not.toContain('private-source');
  expect(preview.rows.map((r: { group: string }) => r.group).sort()).toEqual([
    'active',
    'done',
    'ready',
    'review',
    'review',
  ]);
  expect(preview.estimatedCny).toBeGreaterThan(0);
  expect(preview.unknown).toBe(2);
  expect((await getPipelineJob(ids[2]))?.state).toBe('failed');
  const payload = { action: 'resume', confirmed: true, ids, preview };
  expect((await post({ ...payload, confirmed: false })).status).toBe(400);
  expect((await post({ ...payload, preview: { ...preview, estimatedCny: 0 } })).status).toBe(409);
  const results = await Promise.all([post(payload), post(payload)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await results.find((r) => r.ok)!.json()).toEqual({ queued: 1, active: false });
  const rows = await Promise.all(ids.map((id) => getPipelineJob(id)));
  expect(rows.map((j) => j?.state)).toEqual(['done', 'running', 'queued', 'failed', 'failed']);
});
it('refuses stale status, changed permissions, other accounts and duplicate IDs', async () => {
  const { job, userId, post } = owner();
  const a = await job('failed'),
    b = await job('failed');
  const ids = [a, b];
  expect(validSelection([])).toBe(false);
  expect(validSelection(Array.from({ length: 51 }, (_, i) => String(i)))).toBe(false);
  expect((await post({ action: 'preview', ids: [a, a] })).status).toBe(400);
  expect((await owner().post({ action: 'preview', ids })).status).toBe(409);
  const preview = await previewRecovery(userId, ids);
  db.prepare("UPDATE pipeline_jobs SET state='done' WHERE id=?").run(b);
  await expect(applyRecovery(userId, ids, preview)).rejects.toBeInstanceOf(RecoveryChanged);
  expect((await getPipelineJob(a))?.state).toBe('failed');
  db.prepare('UPDATE projects SET user_id=? WHERE id=(SELECT project_id FROM pipeline_jobs WHERE id=?)').run(
    owner().userId,
    a,
  );
  expect((await post({ action: 'preview', ids })).status).toBe(409);
});
it('rolls back every update when the second job becomes ineligible during confirmation', async () => {
  const { job, userId } = owner();
  const ids = [await job('failed'), await job('failed')].sort();
  const preview = await previewRecovery(userId, ids);
  expect(preview.rows.every((r) => r.group === 'ready')).toBe(true);
  db.exec(`CREATE TEMP TRIGGER conflict_on_second BEFORE UPDATE OF state ON pipeline_jobs
   WHEN old.id='${ids[1]}' AND new.state='queued' BEGIN SELECT RAISE(IGNORE); END;`);
  try {
    await expect(applyRecovery(userId, ids, preview)).rejects.toBeInstanceOf(RecoveryChanged);
    for (const id of ids) expect((await getPipelineJob(id))?.state).toBe('failed');
  } finally {
    db.exec('DROP TRIGGER conflict_on_second');
  }
});
it('keeps ambiguous projects, hidden active runs, rate limits and missing prices out of the batch', async () => {
  const { job, userId } = owner();
  const p = randomUUID(),
    q = randomUUID();
  const ids = [
    await job('failed', 'error', 'create', p),
    await job('failed', 'error', 'create', p),
    await job('failed', 'error', 'create', q),
    await job('failed', '429'),
  ];
  await job('queued', '', 'create', q);
  const preview = await previewRecovery(userId, ids);
  expect(preview.rows.every((r) => r.group === 'review')).toBe(true);
  await expect(applyRecovery(userId, ids, preview)).rejects.toBeInstanceOf(RecoveryChanged);
});

it('queues only the selected work once and keeps the full preview for conflict checks', async () => {
  vi.stubEnv('PIPELINE_QUEUE', '0');
  const { post, job } = owner();
  const projectId = randomUUID();
  const a = await job('failed', '网络异常', 'create', projectId);
  const b = await job('failed');
  const ids = [a, b];
  const preview = await (await post({ action: 'preview', ids })).json();
  expect(preview.rows.find((row: { id: string }) => row.id === a).projectId).toBe(projectId);
  const body = { action: 'resume_selected', confirmed: true, ids, selected: [b], preview };
  const replies = await Promise.all([post(body), post(body)]);
  expect(replies.map(x => x.status).sort()).toEqual([200, 409]);
  expect(await replies.find(x => x.ok)!.json()).toEqual({ queued: 1, active: false });
  expect((await getPipelineJob(a))?.state).toBe('failed');
  expect((await getPipelineJob(b))?.state).toBe('queued');
});

it('does not interpret a partial selection as a legacy all-ready command', async () => {
  vi.stubEnv('PIPELINE_QUEUE', '0');
  const { job, userId, post } = owner();
  const ids = [await job('failed'), await job('failed')];
  const preview = await previewRecovery(userId, ids);
  expect((await post({ action: 'resume', ids, selected: [ids[0]], preview, confirmed: true })).status).toBe(400);
  for (const id of ids) expect((await getPipelineJob(id))?.state).toBe('failed');
});

it('rejects non-ready or unlisted IDs without restoring the eligible subset', async () => {
  vi.stubEnv('PIPELINE_QUEUE', '0');
  const { job, userId, post } = owner();
  const ids = [await job('failed'), await job('failed', '输入无效')];
  const preview = await previewRecovery(userId, ids);
  const offer = { action: 'resume_selected', ids, preview, confirmed: true };
  for (const selected of [[], null, [ids[0], ids[0]]]) {
    expect((await post({ ...offer, selected })).status).toBe(400);
  }
  for (const selected of [ids, [ids[0], await job('failed')]]) {
    expect((await post({ ...offer, selected })).status).toBe(409);
  }
  expect((await getPipelineJob(ids[0]))?.state).toBe('failed');
});

it('requires a fresh quote if a job outside the selection changed', async () => {
  vi.stubEnv('PIPELINE_QUEUE', '0');
  const { job, userId, post } = owner();
  const ids = [await job('failed'), await job('failed')];
  const preview = await previewRecovery(userId, ids);
  db.prepare("UPDATE pipeline_jobs SET attempts=2 WHERE id=?").run(ids[1]);
  const outcome = await post({ action: 'resume_selected', ids, selected: [ids[0]], confirmed: true, preview });
  expect(outcome.status).toBe(409);
  expect((await getPipelineJob(ids[0]))?.state).toBe('failed');
});
