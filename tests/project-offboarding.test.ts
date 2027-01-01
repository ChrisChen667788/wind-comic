import { beforeEach, it, expect } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { GET, POST, PATCH } from '@/app/api/projects/[id]/offboarding/route';
import { GET as comments } from '@/app/api/projects/[id]/comments/stream/route';
import { GET as projectGet } from '@/app/api/projects/[id]/route';
import { emitComment } from '@/lib/event-bus';
import { createProjectShareToken, acceptProjectInvite, projectSeat } from '@/lib/project-share';
import { getPipelineJob, enqueuePipelineJob } from '@/lib/repos/pipeline-job-repo';
import { POST as retry } from '@/app/api/pipeline-jobs/[id]/retry/route';
import { PATCH as edit } from '@/app/api/projects/[id]/route';
import { NextRequest } from 'next/server';

let id: string, owner: string, member: string, other: string, invite: string;
function request(user: string, method = 'GET', payload?: unknown) {
  const account = db.prepare('SELECT * FROM users WHERE id=?').get(user) as any;
  return new NextRequest('http://localhost/offboarding', {
    method,
    headers: user ? { authorization: 'Bearer ' + signToken(account) } : {},
    body: JSON.stringify(payload),
  });
}
const ctx = () => ({ params: Promise.resolve({ id }) });
const preview = async () => (await POST(request(owner, 'POST', { member }), ctx())).json();
const apply = (revision: string, user = owner) =>
  PATCH(request(user, 'PATCH', { member, revision, revokeLinks: true }), ctx());
beforeEach(async () => {
  id = nanoid();
  owner = nanoid();
  member = nanoid();
  other = nanoid();
  for (const u of [owner, member, other])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','Member','member',?)",
    ).run(u, u + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at,share_token) VALUES(?,?,'draft','active',?,?,?)",
  ).run(id, owner, now(), now(), nanoid());
  invite = (await createProjectShareToken({ projectId: id, ownerUserId: owner, role: 'editor' })).token;
  for (const u of [member, other])
    expect((await acceptProjectInvite({ token: invite, userId: u })).ok).toBe(true);
  db.prepare(
    "INSERT INTO project_screenings(id,project_id,owner_user_id,secret_digest,scope,previews,expires_at,created_at) VALUES(?,?,?,?,?,'[]',?,?)",
  ).run(nanoid(), id, owner, nanoid(), '{}', new Date(Date.now() + 60000).toISOString(), now());
  db.prepare(
    "INSERT INTO comments(id,project_id,target_type,target_id,author_user_id,author_name,content,created_at) VALUES(?,?,'project',?,?,'author','review preserved',?)",
  ).run(nanoid(), id, id, member, now());
});
it('previews without mutation, refuses non-owners and rejects a different set of links', async () => {
  const plan = await preview();
  expect(plan).toMatchObject({ invitations: 1, publicLink: 1, screenings: 1 });
  expect(JSON.stringify(plan)).not.toContain(invite);
  expect((await POST(request('', 'POST', { member }), ctx())).status).toBe(401);
  expect((await apply(plan.revision, other)).status).toBe(403);
  expect((await PATCH(request(owner, 'PATCH', { member, revision: plan.revision }), ctx())).status).toBe(400);
  expect((await POST(request(owner, 'POST', { member: owner }), ctx())).status).toBe(400);
  await createProjectShareToken({ projectId: id, ownerUserId: owner });
  expect((await apply(plan.revision)).status).toBe(409);
  expect(await projectSeat(id, member)).toBe('editor');
  expect((await preview()).invitations).toBe(2);
});
it('revokes all shared links together, closes an old stream and keeps other members and old work', async () => {
  const job = await enqueuePipelineJob({ projectId: id, userId: member, type: 'create', payload: {} });
  const context = ctx();
  const access = request(member),
    stream = (await comments(request(member), context)).body!.getReader();
  expect((await stream.read()).done).toBe(false);
  expect((await GET(access, context)).status).toBe(200);
  expect(await getPipelineJob(job.id, member)).toBeTruthy();
  const plan = await preview();
  const race = await Promise.all([apply(plan.revision), apply(plan.revision)]);
  expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await GET(access, context)).status).toBe(403);
  expect((await projectGet(request(member), context)).ok).toBe(false);
  expect((await edit(request(member, 'PATCH', { assetId: 'asset', data: {} }), context)).ok).toBe(false);
  expect(await projectSeat(id, other)).toBe('editor');
  expect((await acceptProjectInvite({ token: invite, userId: member })).ok).toBe(false);
  expect(db.prepare('SELECT share_token FROM projects WHERE id=?').get(id)).toEqual({ share_token: null });
  expect(db.prepare('SELECT id FROM project_screenings WHERE project_id=?').get(id)).toBeUndefined();
  expect(db.prepare('SELECT content FROM comments WHERE project_id=?').get(id)).toEqual({
    content: 'review preserved',
  });
  expect(await getPipelineJob(job.id, member)).toBeNull();
  expect((await retry(request(member, 'POST'), { params: Promise.resolve({ id: job.id }) })).status).toBe(
    404,
  );
  expect(await getPipelineJob(job.id)).toBeTruthy();
  emitComment(id, { commentId: 'another' });
  expect((await stream.read()).done).toBe(true);
});
it('rolls back member removal if link cleanup fails', async () => {
  db.exec(
    "CREATE TRIGGER offboarding_failure BEFORE DELETE ON project_screenings BEGIN SELECT RAISE(ABORT,'fixture'); END",
  );
  try {
    const prior = await preview();
    expect((await apply(prior.revision)).status).toBe(409);
    expect(await projectSeat(id, member)).toBe('editor');
    expect(await preview()).toEqual(prior);
  } finally {
    db.exec('DROP TRIGGER offboarding_failure');
  }
});
