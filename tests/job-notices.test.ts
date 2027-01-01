import { randomUUID } from 'node:crypto';
import { it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { db, now } from '@/lib/db';
import { enqueuePipelineJob } from '@/lib/repos/pipeline-job-repo';
import { createNotification } from '@/lib/repos/notification-repo';
import { signToken } from '@/app/api/auth/lib';
import { GET, POST } from '@/app/api/notifications/route';
vi.mock('@/lib/weekly-digest', () => ({ maybeSendWeeklyDigest: async () => {} }));
const url = 'http://localhost/api/notifications';
function member() {
  const userId = randomUUID();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','user','member',?)",
  ).run(userId, userId + '@example.invalid', now());
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(userId) as Parameters<typeof signToken>[0];
  const headers = { authorization: 'Bearer ' + signToken(user) };
  const list = async (q = '') => (await GET(new NextRequest(url + q, { headers }))).json();
  const post = (body: unknown) =>
    POST(new NextRequest(url, { method: 'POST', headers, body: JSON.stringify(body) }));
  const toggle = async (kind: string, enabled = true) => {
    const response = await post({ action: 'jobNotice', kind, enabled });
    expect(response.status).toBe(200);
  };
  return { userId, list, post, toggle, raw: (body: string) => POST(new NextRequest(url, { method: 'POST', headers, body })) };
}
function setup() {
  const actor = member();
  const id = randomUUID();
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'private-title','active',?,?)",
  ).run(id, actor.userId, now(), now());
  async function finish(state = 'done', step = '', userId = actor.userId) {
    const row = await enqueuePipelineJob({
      userId,
      projectId: id,
      type: 'create',
      payload: { idea: 'private-idea' },
    });
    db.prepare(
      "UPDATE pipeline_jobs SET state=?,step=?,last_error='private-error',attempts=1,updated_at=? WHERE id=?",
    ).run(state, step, now(), row.id);
    return row.id;
  }
  return { ...actor, finish, id };
}
it('keeps notification categories off by default and rejects missing auth or invalid switches', async () => {
  const a = setup();
  await a.finish();
  expect((await a.list()).unreadCount).toBe(0);
  expect((await GET(new NextRequest(url))).status).toBe(401);
  expect((await a.post({ action: 'jobNotice', kind: 'done', enabled: '1' })).status).toBe(400);
  expect((await a.post({ action: 'jobNotice', kind: 'unknown', enabled: true })).status).toBe(400);
});
it('serves one private notification for the latest attempt across concurrent polls and stale read receipts', async () => {
  const a = setup(),
    other = member();
  await a.toggle('done');
  const job = await a.finish();
  await a.finish('failed');
  const snapshots = await Promise.all(Array.from({ length: 4 }, () => a.list()));
  for (const s of snapshots) {
    expect(s.unreadCount).toBe(1);
    expect(s.notifications).toHaveLength(1);
    expect(s.notifications[0].id).toEqual(snapshots[0].notifications[0].id);
    expect(JSON.stringify(s)).not.toContain('private-');
  }
  const msg = snapshots[0].notifications[0];
  expect((await (await other.post({ action: 'markRead', id: msg.id })).json()).updated).toBe(0);
  expect((await a.list()).unreadCount).toBe(1);
  await a.post({ action: 'markRead', id: msg.id });
  expect((await a.list('?unread=1')).notifications).toHaveLength(0);
  db.prepare("UPDATE pipeline_jobs SET state='queued' WHERE id=?").run(job);
  expect((await a.list()).notifications).toHaveLength(0);
  db.prepare("UPDATE pipeline_jobs SET state='done',attempts=2,notice_read_at=NULL WHERE id=?").run(job);
  await a.post({ action: 'markRead', id: msg.id });
  expect((await a.list()).unreadCount).toBe(1);
});
it('distinguishes review from failed, counts beyond the first page and hides disabled categories', async () => {
  const a = setup();
  await a.toggle('review');
  await a.finish('failed', 'video-review');
  await a.finish('failed');
  expect((await a.list()).notifications.map((x: any) => x.type)).toEqual(['job_review']);
  await a.toggle('failed');
  await a.finish('failed');
  const inbox = await a.list('?limit=1');
  expect(inbox.notifications).toHaveLength(1);
  expect(inbox.unreadCount).toBeGreaterThanOrEqual(2);
  await a.toggle('review', false);
  expect((await a.list()).notifications.every((x: any) => x.type === 'job_failed')).toBe(true);
  await a.post({ action: 'markAllRead' });
  expect((await a.list()).unreadCount).toBe(0);
});
it('removes edited project notices and read access immediately on role change', async () => {
  const a = setup(),
    editor = member();
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'editor',?)",
  ).run(randomUUID(), a.id, editor.userId, now());
  await editor.toggle('review');
  await a.finish('failed', 'video-review', editor.userId);
  const inbox = await editor.list();
  expect(inbox.unreadCount).toBe(1);
  db.prepare("UPDATE project_collaborators SET role='viewer' WHERE project_id=?").run(a.id);
  expect(await editor.list()).toMatchObject({ unreadCount: 0, notifications: [] });
  const seen = await editor.post({ action: 'markRead', id: inbox.notifications[0].id });
  expect(await seen.json()).toEqual({ updated: 0 });
});

async function mixedInbox() {
  const a = setup();
  await a.toggle('done');
  await a.finish();
  const note = await createNotification({
    type: 'reply',
    recipientUserId: a.userId,
    sourceUserId: a.userId,
    sourceUserName: 'reviewer',
    projectId: a.id,
  });
  expect((await a.list()).unreadCount).toBe(2);
  return { ...a, note };
}

it.each(['{"action":', 'null', '[]', '{"id":""}', '{"action":"markRead","id":false}', '{"action":null}'])(
  'does not mark anything read on an invalid request %s',
  async (body) => {
    const a = await mixedInbox();
    const result = await a.raw(body);
    expect([result.status, (await a.list()).unreadCount]).toEqual([400, 2]);
  },
);

it('keeps legacy bulk read limited to the original inbox, including an empty request', async () => {
  for (const body of ['', '{}', '{"action":"markRead"}']) {
    const a = await mixedInbox();
    expect(await (await a.raw(body)).json()).toEqual({ updated: 1 });
    const result = await a.list('?unread=1');
    expect(result.unreadCount).toBe(1);
    expect(result.notifications.map((item: { type: string }) => item.type)).toEqual(['job_done']);
  }
});

it('rolls back a mixed read if clearing the task notice fails, then allows one explicit retry', async () => {
  const a = await mixedInbox();
  db.exec(`CREATE TEMP TRIGGER fail_task_ack BEFORE UPDATE OF notice_read_at ON pipeline_jobs
    BEGIN SELECT RAISE(ABORT, 'test-only interrupted write'); END`);
  try {
    const result = await a.post({ action: 'markAllRead' });
    expect(result.status).toBe(503);
    expect(await result.text()).not.toContain('test-only');
    expect((await a.list()).unreadCount).toBe(2);
  } finally {
    db.exec('DROP TRIGGER fail_task_ack');
  }
  expect(await (await a.post({ action: 'markAllRead' })).json()).toEqual({ updated: 2 });
  expect(await (await a.post({ action: 'markAllRead' })).json()).toEqual({ updated: 0 });
  expect((await a.list()).unreadCount).toBe(0);
});
