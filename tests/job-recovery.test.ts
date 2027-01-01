import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { db, now } from '@/lib/db';
import { jobRecovery } from '@/lib/job-recovery';
import {
  enqueuePipelineJob,
  getPipelineJob,
  requeueJob,
  recoveryForJobs,
} from '@/lib/repos/pipeline-job-repo';
import { signToken } from '@/app/api/auth/lib';
import { listInbox } from '@/lib/repos/job-inbox-repo';
import { GET } from '@/app/api/pipeline-jobs/route';
import { POST } from '@/app/api/pipeline-jobs/[id]/retry/route';

it.each([
  ['取回失败 429', 'retrieve'],
  ['video download failed', 'retrieve'],
  ['可能已受理，超时', 'receipt'],
  ['已暂停新视频提交', 'paused'],
  ['预算超限，任务拦截', 'budget'],
  ['触及预算硬上限', 'budget'],
  ['输入无效', 'input'],
  ['INVALID_ARGUMENT', 'input'],
  ['内容含敏感词', 'input'],
  ['引擎不可用', 'provider'],
  ['平台额度不足', 'quota'],
])('does not requeue %s from the failed list', (error, kind) => {
  const r = jobRecovery(error + ' private-note', now());
  expect(r).toMatchObject({ kind, retry: false });
  expect(r.advice).not.toContain('private-note');
});
it('honors the reported cooldown at both sides of the boundary', () => {
  const at = now();
  const input = '429 Retry-After: 23';
  expect(jobRecovery(input, at, Date.parse(at) + 22222)).toMatchObject({
    kind: 'rate',
    retry: false,
    waitSeconds: 1,
  });
  expect(jobRecovery(input, at, Date.parse(at) + 23000)).toMatchObject({ kind: 'rate', retry: true });
  expect(jobRecovery(input, 'unknown').retry).toBe(false);
});
async function fixture(error: string) {
  const projectId = randomUUID(),
    userId = randomUUID();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','user','member',?)",
  ).run(userId, userId + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'project','active',?,?)",
  ).run(projectId, userId, now(), now());
  const token = signToken(
    db.prepare('SELECT * FROM users WHERE id=?').get(userId) as Parameters<typeof signToken>[0],
  );
  const job = await enqueuePipelineJob({ type: 'create', userId, projectId, payload: {} });
  db.prepare("UPDATE pipeline_jobs SET state='failed',last_error=?,attempts=1 WHERE id=?").run(error, job.id);
  const item = await getPipelineJob(job.id, userId);
  const url = 'http://localhost/api/pipeline-jobs';
  const auth = { authorization: 'Bearer ' + token };
  const list = async () => (await GET(new NextRequest(url, { headers: auth }))).json();
  const retry = async (updated = job.updatedAt) =>
    POST(
      new NextRequest(url + '/' + job.id + '/retry', {
        method: 'POST',
        headers: { ...auth, 'x-job-updated': updated },
      }),
      { params: Promise.resolve({ id: job.id }) },
    );
  return { projectId, userId, item: item!, list, retry };
}
it.each(['预算超限', '429 Retry-After: 900', '输入无效', '视频转存中断'])(
  'also refuses a direct retry of %s and hides provider details',
  async (error) => {
    const { item, list, retry } = await fixture(error + ' private-note https://example.invalid/raw');
    const body = await list();
    expect(JSON.stringify(body)).not.toMatch(/private-note|example\.invalid/);
    expect(body.jobs[0].recovery.retry).toBe(false);
    expect((await retry()).status).toBe(409);
    expect((await getPipelineJob(item.id))?.state).toBe('failed');
  },
);
it('checks for a late receipt even after a retryable result was displayed', async () => {
  const { item, list, retry, projectId } = await fixture('普通失败');
  expect((await list()).jobs[0].recovery.retry).toBe(true);
  db.prepare(
    "INSERT INTO project_video_submissions(id,project_id,run_digest,shot_number,provider,status,submitted_at,updated_at) VALUES(?,?,'local',1,'fixture','accepted',?,?)",
  ).run(randomUUID(), projectId, now(), now());
  expect((await recoveryForJobs([item])).get(item.id)).toMatchObject({ kind: 'receipt', retry: false });
  expect((await retry()).status).toBe(409);
});
it('preserves retry for a recoverable failure, rejects stale screens and admits one concurrent request', async () => {
  const { item, userId, retry } = await fixture('网络异常');
  expect((await retry('prior')).status).toBe(409);
  expect(await requeueJob(item.id, randomUUID())).toBe(false);
  expect(
    (
      await Promise.all([
        requeueJob(item.id, userId, item.updatedAt),
        requeueJob(item.id, userId, item.updatedAt),
      ])
    ).sort(),
  ).toEqual([false, true]);
  expect((await getPipelineJob(item.id))?.state).toBe('queued');
});

it('distinguishes failure reasons in the inbox without publishing raw errors', async () => {
  const { userId } = await fixture('视频转存中断 private-note');
  const { items } = await listInbox(userId);
  expect(items[0].reason).toBe('原结果取回失败');
  expect(JSON.stringify(items)).not.toContain('private-note');
});

it.each([
  'Sun, 06 Nov 1994 08:49:37 GMT',
  'Sunday, 06-Nov-94 08:49:37 GMT',
  'Sun Nov  6 08:49:37 1994',
])('applies a Retry-After date until the exact UTC boundary (%s)', (date) => {
  const at = Date.parse('1994-11-06T08:49:37Z');
  const text = 'HTTP 429 Retry-After: ' + date;
  expect(jobRecovery(text, 'unknown', at - 1)).toMatchObject({ kind: 'rate', retry: false, waitSeconds: 1 });
  expect(jobRecovery(text, 'unknown', at)).toMatchObject({ kind: 'rate', retry: true });
});

it.each(['-2', '1.5', 'later', '0 Retry-After: 60', 'Sun, 31 Feb 2036 08:49:37 GMT'])(
  'keeps retry closed on a malformed or conflicting delay (%s)', (value) => {
    expect(jobRecovery('429 Retry-After: ' + value, '2025-10-10T12:00:00Z')).toMatchObject({
      kind: 'rate', retry: false,
    });
  },
);

it('distinguishes delay seconds from status codes while keeping hard stops intact', () => {
  const at = '2025-10-10T12:00:00Z';
  for (const seconds of [400, 401, 403, 422, 2056]) {
    const text = '429 Retry-After: ' + seconds;
    expect(jobRecovery(text, at, Date.parse(at))).toMatchObject({ kind: 'rate', retry: false, waitSeconds: seconds });
    expect(jobRecovery(text, at, Date.parse(at) + seconds * 1000)).toMatchObject({ kind: 'rate', retry: true });
    expect(jobRecovery('取回失败 ' + text, at)).toMatchObject({ kind: 'retrieve', retry: false });
    expect(jobRecovery('预算超限 ' + text, at)).toMatchObject({ kind: 'budget', retry: false });
  }
});

it('blocks a direct retry until the provider date and does not expose the original error', async () => {
  const date = new Date(Date.now() + 3600000).toUTCString();
  const { item, list, retry } = await fixture('429 Retry-After: ' + date + ' private-note');
  const body = await list();
  expect(body.jobs[0].recovery).toMatchObject({ kind: 'rate', retry: false });
  expect(body.jobs[0].recovery.waitSeconds).toBeGreaterThan(0);
  expect(JSON.stringify(body)).not.toContain('private-note');
  expect((await retry()).status).toBe(409);
  expect((await getPipelineJob(item.id))?.state).toBe('failed');
});
