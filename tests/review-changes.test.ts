import { it, expect, vi, beforeEach } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { GET } from '@/app/api/projects/[id]/review-changes/route';
import { reviewTime } from '@/lib/review-changes';

const actor = vi.hoisted(() => ({ sub: '' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => (actor.sub ? actor : null) }));
let project: string, owner: string, editor: string, reader: string;
function open(query = '') {
  return GET(new Request('http://localhost/review-changes?' + query), {
    params: Promise.resolve({ id: project }),
  });
}
function note(shot: number, seconds: number, stage: string, assignee?: string, request = '修正边缘') {
  const id = nanoid();
  db.prepare(
    'INSERT INTO project_frame_notes(id,project_id,shot_number,author_user_id,revision,snapshot,created_at,review_state,review_data) VALUES(?,?,?,?,?,?,?,?,?)',
  ).run(
    id,
    project,
    shot,
    owner,
    'private',
    JSON.stringify({
      request,
      frame: { seconds, ordinal: 6, version: 2, image: 'never-export', binding: 'private' },
    }),
    now(),
    stage,
    assignee ? JSON.stringify({ assignee, reason: '边缘不齐', candidate: { image: 'never-export' } }) : null,
  );
  return id;
}
function comment(pid: string, target: string, text: string, deleted = false) {
  db.prepare(
    "INSERT INTO comments(id,project_id,target_type,target_id,author_user_id,author_name,content,created_at,deleted_at) VALUES(?,?,'shot',?,?,'PrivateAuthor',?,?,?)",
  ).run(nanoid(), pid, target, owner, text, now(), deleted ? now() : null);
}
beforeEach(() => {
  project = nanoid();
  owner = nanoid();
  editor = nanoid();
  reader = nanoid();
  actor.sub = owner;
  for (const id of [owner, editor, reader])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','PrivateName','member',?)",
    ).run(id, id + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'PrivateProject','active',?,?)",
  ).run(project, owner, now(), now());
  for (const [id, role] of [
    [editor, 'editor'],
    [reader, 'commenter'],
  ])
    db.prepare(
      'INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,?,?)',
    ).run(nanoid(), project, id, role, now());
});
it('orders by shot then millisecond, distinguishes unassigned and departed and does not invent timing', async () => {
  note(10, 0, 'submitted', editor);
  note(1, 12.1, 'returned', owner);
  note(1, 0.25, 'open');
  note(2, 0.1, 'returned', 'departed-user');
  note(2, 0.2, 'accepted', editor);
  comment(project, project + ':1', '对白再慢些');
  const base = await (await open()).json();
  expect(base.total).toBe(4);
  const report = await (await open('comments=1')).json();
  expect(report.preview.map((item: any) => [item.shot, item.time, item.role])).toEqual([
    [1, '00:00:00.250', 'unassigned'],
    [1, '00:00:12.100', 'owner'],
    [1, '', 'unassigned'],
    [2, '00:00:00.100', 'departed'],
    [10, '00:00:00.000', 'editor'],
  ]);
  expect(reviewTime(3600001)).toBe('01:00:00.001');
  const filtered = await (await open('stage=returned&role=owner&shot=1')).json();
  expect(filtered).toMatchObject({ total: 4, matched: 1 });
  expect(filtered.summary).toContain('制片人');
  expect(filtered.preview[0].reason).toBe('边缘不齐');
});
it('omits identities, private fields, links, deleted or misplaced comments, and escapes spreadsheet formulas', async () => {
  note(4, 0, 'returned', editor, '@someone 把这一处修一下');
  for (const text of [
    '=1+1',
    '客户,说"修改"',
    'person@example.invalid',
    'https://example.invalid/asset',
    editor,
    '请联系我',
  ])
    comment(project, project + ':1', text);
  comment(project, project + ':1', 'removed', true);
  comment(project, 'unrelated:1', 'wrong-target');
  comment('different', project + ':1', 'wrong-project');
  const result = await (await open('comments=1')).json();
  expect(result.matched).toBe(7);
  const r = await open('comments=1&csv=' + result.revision);
  expect(r.headers.get('content-type')).toContain('text/csv');
  expect(r.headers.get('cache-control')).toContain('no-store');
  const csv = await r.text();
  expect(csv).toContain("'=1+1");
  expect(csv).toContain('客户,说""修改""');
  for (const text of [csv, JSON.stringify(result)]) {
    expect(text).not.toMatch(/private|never-export|@|example|wrong-|removed|联系我/i);
    for (const id of [project, owner, editor]) expect(text).not.toContain(id);
    expect(text).toContain('隐藏');
  }
});
it('requires current export rights for preview and download and rejects changed rows or filters', async () => {
  const item = note(1, 0, 'returned', editor);
  actor.sub = editor;
  const before = await (await open()).json();
  const query = 'csv=' + before.revision;
  expect((await open(query)).status).toBe(200);
  expect((await open('role=owner&' + query)).status).toBe(409);
  db.prepare("UPDATE project_frame_notes SET review_state='accepted' WHERE id=?").run(item);
  expect((await open(query)).status).toBe(409);
  db.prepare("UPDATE project_collaborators SET role='viewer' WHERE user_id=?").run(editor);
  for (const id of [reader, editor, 'unrelated', '']) {
    actor.sub = id;
    expect((await open()).status).toBe(id ? 403 : 401);
    expect((await open(query)).status).toBe(id ? 403 : 401);
  }
});
it('caps the on-screen preview only and rejects invalid filters', async () => {
  for (const query of ['shot=-2', 'stage=accepted', 'role=constructor', 'stage=discussion', 'comments=yes'])
    expect((await open(query)).status).toBe(400);
  for (let i = 1; i <= 64; i++) note(i, 0.1, 'open');
  const all = await (await open()).json();
  expect(all.preview).toHaveLength(60);
  expect(all.matched).toBe(64);
  expect((await (await open('csv=' + all.revision)).text()).trim().split('\r\n')).toHaveLength(65);
});
