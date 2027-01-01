import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { expect, it } from 'vitest';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { requireProjectAccess } from '@/lib/auth-guard';
import {
  createProjectShareToken,
  acceptProjectInvite,
  updateCollaboratorRole,
  getProjectShareToken,
} from '@/lib/project-share';
import { DELETE } from '@/app/api/projects/[id]/invite/route';
import { GET as exportEdl } from '@/app/api/projects/[id]/export-edl/route';
import {
  enqueuePipelineJob,
  requeueJob,
  recoveryForJobs,
  getPipelineJob,
} from '@/lib/repos/pipeline-job-repo';
function fixture() {
  const id = randomUUID();
  const users = ['owner', 'editor', 'commenter', 'viewer'].map((role) => {
    const userId = randomUUID();
    db.prepare(
      "INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES(?,?,?,'x','member',?)",
    ).run(userId, userId + '@example.invalid', role, now());
    if (role === 'owner')
      db.prepare(
        "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'project','active',?,?)",
      ).run(id, userId, now(), now());
    else
      db.prepare(
        'INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,?,?)',
      ).run(randomUUID(), id, userId, role, now());
    const user = db.prepare('SELECT * FROM users WHERE id=?').get(userId) as Parameters<typeof signToken>[0];
    const request = (url = 'http://localhost/') =>
      new NextRequest(url, { headers: { authorization: 'Bearer ' + signToken(user) } });
    return { userId, role, request };
  });
  return { id, users };
}
it('keeps persisted collaboration roles while separating owner spending from editing and export', async () => {
  const { id, users } = fixture();
  const permissions = ['view', 'comment', 'edit', 'export', 'spend'] as const;
  const expected = [
    [true, true, true, true, true],
    [true, true, true, true, false],
    [true, true, false, false, false],
    [true, false, false, false, false],
  ];
  for (const [i, user] of users.entries()) {
    const actual = await Promise.all(
      permissions.map(async (permission) => (await requireProjectAccess(user.request(), id, permission)).ok),
    );
    expect(actual, user.role).toEqual(expected[i]);
  }
});
it('checks editor export through the actual route again after a downgrade', async () => {
  const {
    id,
    users: [owner, editor],
  } = fixture();
  const call = () => exportEdl(editor.request(), { params: Promise.resolve({ id }) });
  expect((await call()).status).not.toBe(403);
  expect(await updateCollaboratorRole(id, editor.userId, 'commenter', owner.userId)).toBe(true);
  expect((await call()).status).toBe(403);
});
it('revokes an old link only under the issuing project and does not remove an existing member', async () => {
  const {
    id,
    users: [owner, editor],
  } = fixture();
  const { token } = await createProjectShareToken({
    projectId: id,
    ownerUserId: owner.userId,
    role: 'editor',
  });
  const drop = (project: string) =>
    DELETE(owner.request('http://localhost/invite?token=' + token), {
      params: Promise.resolve({ id: project }),
    });
  expect((await drop(randomUUID())).status).toBe(404);
  expect(await getProjectShareToken(token)).toBeTruthy();
  expect((await drop(id)).status).toBe(200);
  expect((await acceptProjectInvite({ token, userId: randomUUID() })).ok).toBe(false);
  expect((await requireProjectAccess(editor.request(), id, 'edit')).ok).toBe(true);
});
it('retains read access to historical editor jobs without offering or executing a paid retry', async () => {
  const {
    id,
    users: [, editor],
  } = fixture();
  const job = await enqueuePipelineJob({ type: 'create', userId: editor.userId, projectId: id, payload: {} });
  db.prepare("UPDATE pipeline_jobs SET state='failed',last_error='连接中断' WHERE id=?").run(job.id);
  const row = await getPipelineJob(job.id, editor.userId);
  expect(row?.id).toBe(job.id);
  expect((await recoveryForJobs([row!])).get(job.id)?.retry).toBe(false);
  expect(await requeueJob(job.id, editor.userId)).toBe(false);
});
it('blocks generation and private handoff before invoking project services even for an editor', async () => {
  const {
    id,
    users: [owner, editor],
  } = fixture();
  const params = { params: Promise.resolve({ id }) };
  const render = await import('@/app/api/projects/[id]/regenerate-shot-4k/route');
  const handoff = await import('@/app/api/projects/[id]/handoff/route');
  expect((await render.POST(editor.request(), params)).status).toBe(403);
  expect((await handoff.GET(editor.request(), params)).status).toBe(403);
  expect((await requireProjectAccess(owner.request(), id, 'handoff')).ok).toBe(true);
  const { mayRunJob } = await import('@/lib/repos/pipeline-job-repo');
  for (const type of ['create', 'voice-retake', 'pull-sheet']) {
    expect(await mayRunJob({ projectId: id, userId: editor.userId, type })).toBe(false);
    expect(await mayRunJob({ projectId: id, userId: null, type })).toBe(false);
    expect(await mayRunJob({ projectId: id, userId: owner.userId, type })).toBe(true);
  }
});
it('never grants an owner seat through an invitation or a stale collaborator row', async () => {
  const {
    id,
    users: [owner, editor],
  } = fixture();
  db.prepare("UPDATE project_collaborators SET role='owner' WHERE project_id=? AND user_id=?").run(
    id,
    editor.userId,
  );
  expect((await requireProjectAccess(editor.request(), id, 'spend')).ok).toBe(false);
  const { token } = await createProjectShareToken({ projectId: id, ownerUserId: owner.userId });
  db.prepare("UPDATE project_share_tokens SET role='owner' WHERE token=?").run(token);
  expect((await acceptProjectInvite({ token, userId: editor.userId })).ok).toBe(false);
  db.prepare('DELETE FROM projects WHERE id=?').run(id);
  expect((await requireProjectAccess(editor.request(), id, 'view')).ok).toBe(false);
});
it('keeps one membership on concurrent acceptance and refuses links after a project transfer', async () => {
  const {
    id,
    users: [owner, editor],
  } = fixture();
  const guest = randomUUID();
  const { token } = await createProjectShareToken({
    projectId: id,
    ownerUserId: owner.userId,
    role: 'editor',
  });
  const join = () => acceptProjectInvite({ token, userId: guest });
  expect((await Promise.all([join(), join()])).map((r) => r.ok)).toEqual([true, true]);
  expect((await getProjectShareToken(token))?.acceptCount).toBe(1);
  expect(
    db
      .prepare('SELECT COUNT(*) AS n FROM project_collaborators WHERE project_id=? AND user_id=?')
      .get(id, guest),
  ).toEqual({ n: 1 });
  db.prepare('UPDATE projects SET user_id=? WHERE id=?').run(editor.userId, id);
  expect(await getProjectShareToken(token)).toBeNull();
  expect((await join()).ok).toBe(false);
});
