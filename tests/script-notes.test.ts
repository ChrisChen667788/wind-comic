import { it, expect } from 'vitest';
import { db, now } from '@/lib/db';
import { nanoid } from 'nanoid';
import { createAsset, updateAsset } from '@/lib/repos/asset-repo';
import { addScriptNote } from '@/lib/repos/script-notes';
import { GET, POST, PATCH, DELETE } from '@/app/api/projects/[id]/script-notes/route';
import { signToken } from '@/app/api/auth/lib';
async function setup() {
  const owner = nanoid(),
    viewer = nanoid(),
    commenter = nanoid(),
    stranger = nanoid(),
    id = nanoid();
  for (const u of [owner, viewer, commenter, stranger])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','editor','member',?)",
    ).run(u, u + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'review','active',?,?)",
  ).run(id, owner, now(), now());
  for (const [user, role] of [
    [viewer, 'viewer'],
    [commenter, 'commenter'],
  ])
    db.prepare(
      'INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,?,?)',
    ).run(nanoid(), id, user, role, now());
  const asset = await createAsset({
    projectId: id,
    type: 'script',
    name: '剧本',
    data: { latestPolish: { at: 'review-A', polished: '第一幕\r\n等我！\r\n\r\n第二幕\r\n等我！' } },
  });
  async function request(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    user: string,
    body?: unknown,
    assetId = asset.id,
  ) {
    const route = { GET, POST, PATCH, DELETE }[method];
    return route(
      new Request('http://localhost/api/projects/' + id + '/script-notes?assetId=' + assetId, {
        method,
        headers: user ? { authorization: 'Bearer ' + signToken({ id: user, role: 'user' }) } : new Headers(),
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id }) },
    );
  }
  async function read(user = owner) {
    return (await request('GET', user)).json();
  }
  const base = await read();
  const note = { scriptRevision: base.scriptRevision, line: 2, text: '检查语气' };
  return { owner, viewer, commenter, stranger, asset, request, read, note };
}
it('pins a duplicate to its exact row, invalidates on deletion and never copies script text into notes', async () => {
  const { owner, asset, request, read, note } = await setup();
  expect((await request('POST', owner, note)).status).toBe(200);
  const current = await read();
  expect(current.notes).toMatchObject([{ line: 2, text: note.text, done: false, mine: true }]);
  expect(JSON.stringify(current)).not.toContain('等我');
  const raw = db.prepare('SELECT content FROM comments WHERE id=?').get(current.notes[0].id) as {
    content: string;
  };
  expect(raw.content).not.toContain('等我');
  await updateAsset(asset.id, { data: { latestPolish: { at: 'review-B', polished: '第二幕\n等我！' } } });
  expect((await read()).notes).toMatchObject([{ line: null, originalLine: 2, done: false }]);
  expect((await request('POST', owner, note)).status).toBe(409);
  expect(await addScriptNote(asset, { id: owner, name: 'editor' }, 2, 'late')).toBe('conflict');
  expect((await read()).notes).toHaveLength(1);
});
it('checks membership and roles before listing, writing, resolving, reopening or removing a note', async () => {
  const { owner, viewer, commenter, stranger, request, read, note } = await setup();
  const other = await setup();
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE'] as const) {
    expect((await request(method, '')).status).toBe(401);
    expect((await request(method, stranger)).status).toBe(403);
    expect((await request(method, owner, undefined, other.asset.id)).status).toBe(404);
  }
  expect(await read(viewer)).toMatchObject({ canEdit: false, canComment: false });
  expect((await request('POST', viewer, note)).status).toBe(403);
  expect((await request('POST', commenter, note)).status).toBe(200);
  const [{ id, version }] = (await read()).notes;
  const change = { id, version, done: true };
  expect((await request('PATCH', commenter, change)).status).toBe(403);
  expect((await request('PATCH', owner, change)).status).toBe(200);
  expect((await request('PATCH', owner, change)).status).toBe(409);
  expect((await read(viewer)).notes).toMatchObject([{ done: true, version: 2, mine: false }]);
  expect((await request('PATCH', owner, { id, version: 2, done: false })).status).toBe(200);
  expect((await request('DELETE', owner, { id, version: 3 })).status).toBe(409);
  expect((await request('DELETE', commenter, { id, version: 3 })).status).toBe(200);
  expect((await read()).notes).toEqual([]);
});
it.each([
  { line: 0 },
  { line: 3 },
  { line: 6 },
  { line: 2.2 },
  { line: '2' },
  { text: '  ' },
  { text: 'z'.repeat(501) },
])('rejects invalid text and empty or nonexistent lines %#', async (input) => {
  const { owner, request, read, note } = await setup();
  expect((await request('POST', owner, { ...note, ...input })).status).toBe(400);
  expect((await read()).notes).toEqual([]);
});
it.each(['script-original', 'script-ru'])('does not attach review notes to %s', async (name) => {
  const { owner, asset, request, note } = await setup();
  const copy = await createAsset({
    projectId: asset.project_id,
    type: 'script',
    name,
    data: JSON.parse(asset.data),
  });
  expect((await request('GET', owner, undefined, copy.id)).status).toBe(404);
  expect((await request('POST', owner, note, copy.id)).status).toBe(404);
  expect(await addScriptNote(copy, { id: owner, name: 'editor' }, 2, '建议')).toBe('invalid');
});
