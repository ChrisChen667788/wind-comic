import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import { db, now } from '@/lib/db';
import { inboxGroups, validInboxChange } from '@/lib/job-inbox';
import { listInbox, saveInbox } from '@/lib/repos/job-inbox-repo';
import { deleteProject } from '@/lib/repos/project-repo';
import {
  enqueuePipelineJob,
  getPipelineJob,
  listPipelineJobs,
  requeueJob,
} from '@/lib/repos/pipeline-job-repo';
import { GET, PATCH } from '@/app/api/pipeline-jobs/inbox/route';
import { signToken } from '@/app/api/auth/lib';

function user(name: string) {
  const id = randomUUID();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x',?,'member',?)",
  ).run(id, id + '@example.invalid', name, now());
  return id;
}
async function fixture() {
  const owner = user('author'),
    id = randomUUID();
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,episode_number,created_at,updated_at) VALUES(?,?,'回家','active',7,?,?)",
  ).run(id, owner, now(), now());
  const job = await enqueuePipelineJob({
    type: 'voice-retake',
    projectId: id,
    userId: owner,
    payload: { idea: 'private-idea', shots: [3, 3, 1, -2].map((shotNumber) => ({ shotNumber })) },
  });
  db.prepare("UPDATE pipeline_jobs SET state='failed',attempts=2,last_error='private-error' WHERE id=?").run(
    job.id,
  );
  const item = (await listInbox(owner)).items[0];
  return { owner, id, job, item };
}
it('checks the current project and task owner, including the regular queue and retry', async () => {
  const { owner, id, job, item } = await fixture();
  expect(item).toMatchObject({
    episode: 7,
    read: false,
    shots: [3, 1],
    stage: '配音重录',
    kind: 'failed',
    revision: 0,
  });
  const outsider = user('other');
  expect(await listInbox(outsider)).toEqual({ items: [], more: false });
  expect(await saveInbox(outsider, item)).toBe(false);
  db.prepare('UPDATE projects SET user_id=? WHERE id=?').run(outsider, id);
  expect((await listInbox(owner)).items).toEqual([]);
  expect((await listInbox(outsider)).items).toEqual([]);
  expect(await saveInbox(owner, item)).toBe(false);
  expect(await listPipelineJobs({ userId: owner, currentAccessOnly: true })).toEqual([]);
  expect(await getPipelineJob(job.id, owner)).toBeNull();
  expect(await requeueJob(job.id, owner)).toBe(false);
  expect(await requeueJob(job.id, outsider)).toBe(false);
  expect((await getPipelineJob(job.id))?.state).toBe('failed');
});
it('reloads read state, rejects stale tabs and makes the next failure unread', async () => {
  const { owner, id, job, item } = await fixture();
  expect(await saveInbox(owner, { ...item, read: true })).toBe(true);
  expect(await saveInbox(owner, item)).toBe(false);
  const saved = (await listInbox(owner)).items[0];
  expect(saved).toMatchObject({ read: true, revision: 1 });
  expect(await saveInbox(owner, { ...saved, read: false })).toBe(true);
  expect((await listInbox(owner)).items[0].read).toBe(false);
  expect(await requeueJob(job.id, owner)).toBe(true);
  expect((await listInbox(owner)).items).toHaveLength(0);
  db.prepare("UPDATE pipeline_jobs SET state='failed',attempts=3 WHERE id=?").run(job.id);
  expect(await saveInbox(owner, item)).toBe(false);
  expect((await listInbox(owner)).items[0]).toMatchObject({ read: false, revision: 0 });
  expect(await deleteProject(id, owner)).toBe(true);
  expect(db.prepare('SELECT * FROM project_job_inbox WHERE project_id=?').all(id)).toEqual([]);
});
it('shows only active editors and clears a revoked handler from the display', async () => {
  const { owner, id } = await fixture();
  const member = randomUUID(),
    viewer = randomUUID();
  for (const [key, role] of [
    [member, 'editor'],
    [viewer, 'viewer'],
  ]) {
    db.prepare(
      'INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,?,?)',
    ).run(key, id, user(role), role, now());
  }
  const item = (await listInbox(owner)).items[0];
  expect(item.choices.map((c) => c.id)).toEqual(['self', member]);
  expect(await saveInbox(owner, { ...item, handler: viewer })).toBe(false);
  expect(await saveInbox(owner, { ...item, handler: member })).toBe(true);
  const saved = (await listInbox(owner)).items[0];
  expect(inboxGroups([saved], 'handler')[0].label).toBe('editor');
  db.prepare("UPDATE project_collaborators SET role='viewer' WHERE id=?").run(member);
  expect(await saveInbox(owner, saved)).toBe(false);
  const cleared = (await listInbox(owner)).items[0];
  expect(cleared.handler).toBe('');
  expect(JSON.stringify(cleared)).not.toContain(member);
});
it('only surfaces unresolved or overdue video receipts, without touching payment state', async () => {
  const { owner, id } = await fixture();
  for (const [i, status] of [
    'accepted',
    'accepted',
    'sending',
    'uncertain',
    'finished',
    'reviewed',
    'rejected',
  ].entries()) {
    const t = i === 0 ? now() : '2020-01-01T00:00:00.000Z';
    db.prepare(
      "INSERT INTO project_video_submissions(id,project_id,run_digest,shot_number,provider,status,submitted_at,updated_at) VALUES(?,?,'private-run',?,'private-alias',?,?,?)",
    ).run(randomUUID(), id, i + 1, status, t, t);
  }
  const { items } = await listInbox(owner);
  expect(
    items
      .filter((i) => i.kind === 'review')
      .flatMap((i) => i.shots)
      .sort(),
  ).toEqual([2, 3, 4]);
  expect(inboxGroups(items, 'episode')).toHaveLength(1);
  expect(inboxGroups(items, 'shot')).toHaveLength(4);
  expect(inboxGroups(items, 'stage')).toHaveLength(2);
  expect(JSON.stringify(items)).not.toContain('private-');
  const review = items.find((i) => i.kind === 'review')!;
  expect(await saveInbox(owner, { ...review, read: true })).toBe(true);
  expect((await listInbox(owner)).items.find((i) => i.id === review.id)?.read).toBe(true);
  expect(
    db.prepare("SELECT id FROM project_video_submissions WHERE project_id=? AND status='uncertain'").all(id),
  ).toHaveLength(1);
});
it('paginates older failures and keeps rows out of other projects with the same episode number', async () => {
  const { owner, id } = await fixture();
  for (let i = 0; i < 100; i++) {
    db.prepare(
      "INSERT INTO pipeline_jobs(id,type,project_id,user_id,state,created_at,updated_at) VALUES(?,'create',?,?,'failed',?,?)",
    ).run(randomUUID(), id, owner, now(), now());
  }
  const a = await listInbox(owner),
    b = await listInbox(owner, 100);
  expect(a.more).toBe(true);
  expect(b.more).toBe(false);
  expect(new Set([...a.items, ...b.items].map((i) => i.id)).size).toBe(101);
  expect(inboxGroups([a.items[0], { ...b.items[0], projectId: 'other' }], 'episode')).toHaveLength(2);
});
it('requires authentication, scoped input and no caching on the inbox route', async () => {
  const { owner, item } = await fixture();
  const url = 'http://localhost/api/pipeline-jobs/inbox';
  const token = signToken(
    db.prepare('SELECT * FROM users WHERE id=?').get(owner) as Parameters<typeof signToken>[0],
  );
  const headers = { authorization: 'Bearer ' + token };
  const change = (data: unknown) =>
    PATCH(new Request(url, { method: 'PATCH', headers, body: JSON.stringify(data) }));
  expect((await GET(new Request(url))).status).toBe(401);
  expect((await PATCH(new Request(url, { method: 'PATCH' }))).status).toBe(401);
  expect((await GET(new Request(url + '?offset=-1', { headers }))).status).toBe(400);
  const res = await GET(new Request(url, { headers }));
  expect(res.headers.get('cache-control')).toContain('no-store');
  expect((await res.json()).items).toEqual([item]);
  expect(validInboxChange(null)).toBe(false);
  expect((await change({ ...item, read: 'true' })).status).toBe(400);
  expect((await change({ ...item, id: 'missing' })).status).toBe(409);
  expect((await change({ ...item, read: true })).status).toBe(200);
  expect((await change(item)).status).toBe(409);
});

it('groups a shared editor across projects while separating namesakes', async () => {
  const { owner, id } = await fixture();
  const a = user('小林'),
    b = user('小林');
  const projects = [id, randomUUID(), randomUUID()];
  for (const [i, project] of projects.entries()) {
    if (i) {
      db.prepare(
        "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'作品','active',?,?)",
      ).run(project, owner, now(), now());
      const job = await enqueuePipelineJob({
        type: 'create',
        projectId: project,
        userId: owner,
        payload: {},
      });
      db.prepare("UPDATE pipeline_jobs SET state='failed' WHERE id=?").run(job.id);
    }
    db.prepare(
      "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'editor',?)",
    ).run(randomUUID(), project, i === 2 ? b : a, now());
  }
  for (const x of (await listInbox(owner)).items)
    expect(await saveInbox(owner, { ...x, handler: x.choices[1].id })).toBe(true);
  const page = await listInbox(owner);
  expect(
    inboxGroups(page.items, 'handler')
      .map((g) => g.items.length)
      .sort(),
  ).toEqual([1, 2]);
  expect(JSON.stringify(page)).not.toContain(a);
  expect(JSON.stringify(page)).not.toContain(b);
});
