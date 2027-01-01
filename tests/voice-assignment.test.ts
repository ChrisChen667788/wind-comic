import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { GET, POST } from '@/app/api/projects/[id]/voice-overrides/route';
import { createAsset, listAssetsByType } from '@/lib/repos/asset-repo';
import { resolveWithCast, saveVoiceCast } from '@/lib/voice-cast';
import { effectiveVoice } from '@/lib/voice-routing';

function setup() {
  const id = randomUUID(),
    owner = randomUUID(),
    editor = randomUUID(),
    reader = randomUUID(),
    stranger = randomUUID();
  for (const user of [owner, editor, reader, stranger]) {
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','speaker','member',?)",
    ).run(user, user + '@example.invalid', now());
  }
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at,script_language) VALUES(?,?,'试音','active',?,?,'zh')",
  ).run(id, owner, now(), now());
  for (const [user, role] of [
    [editor, 'editor'],
    [reader, 'viewer'],
  ]) {
    db.prepare(
      'INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,?,?)',
    ).run(randomUUID(), id, user, role, now());
  }
  const ctx = { params: Promise.resolve({ id }) };
  const request = (user: string, body?: unknown, legacy = false) => {
    const token = signToken(
      db.prepare('SELECT * FROM users WHERE id=?').get(user) as Parameters<typeof signToken>[0],
    );
    return new Request(
      'http://localhost/api/projects/' + id + '/voice-overrides' + (legacy ? '' : '?plan=1'),
      {
        method: body === undefined ? 'GET' : 'POST',
        headers: { authorization: 'Bearer ' + token },
        body: JSON.stringify(body),
      },
    );
  };
  const read = (user = owner) => GET(request(user), ctx);
  const write = (body: unknown, user = owner) => POST(request(user, body), ctx);
  return { id, owner, editor, reader, stranger, ctx, request, read, write };
}

it('keeps all returning voices after inserting a narrator without persisting a preview or returning dialogue', async () => {
  const { id, read } = setup();
  const names = ['李长安', '柳如烟', '陈叔'];
  const locked = resolveWithCast(names, null).added;
  await saveVoiceCast(id, locked);
  const shots = ['旁白', ...names, '李长安'].map((speaker, i) => ({
    shotNumber: i + 1,
    characters: [speaker],
    scriptSource: { scene: i < 3 ? 1 : 2 },
    dialogue: i === 4 ? 'Where is the old watch?' : '在山脚下的旧表铺。',
  }));
  await createAsset({
    projectId: id,
    type: 'script',
    name: 'script-en',
    data: { shots: [{ shotNumber: 99, character: '副稿', dialogue: 'Wrong' }] },
  });
  await createAsset({ projectId: id, type: 'script', name: '剧本', data: { shots } });
  const before = await listAssetsByType(id, 'voice-cast');
  const res = await read();
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toContain('no-store');
  const b = await res.json();
  expect(JSON.stringify(b)).not.toMatch(/Where is|旧表铺|副稿/);
  const rows = b.sheet.rows;
  expect(rows.map((row: { speaker: string }) => row.speaker)).toEqual(['旁白', ...names]);
  expect(rows[0].fixed).toBe(false);
  for (const [i, n] of names.entries())
    expect(rows[i + 1]).toMatchObject({ speaker: n, automatic: locked[n], fixed: true });
  expect(rows[1].uses).toEqual([
    { scene: 1, shot: 2, language: 'zh' },
    { scene: 2, shot: 5, language: 'en' },
  ]);
  expect(await listAssetsByType(id, 'voice-cast')).toEqual(before);
  expect(await listAssetsByType(id, 'voice-overrides')).toEqual([]);
});
it('retains the original voice and recordings of other roles, including entries outside the catalog', async () => {
  const { id, read, write, request, ctx, owner } = setup();
  await saveVoiceCast(id, { 甲: 'legacy-speaker', 乙: 'other' });
  const data = {
    shots: [
      { shotNumber: 7, character: '甲', dialogue: '在这里。' },
      { shotNumber: 9, character: '乙', dialogue: '我知道。' },
    ],
  };
  db.prepare('UPDATE projects SET script_data=? WHERE id=?').run(JSON.stringify(data), id);
  await createAsset({
    projectId: id,
    type: 'shot-audio',
    name: '录音',
    shotNumber: 9,
    data: { voiceId: 'other' },
  });
  const before = await listAssetsByType(id, 'shot-audio');
  const initial = await (await read()).json();
  expect(initial.sheet.rows[0].automatic).toBe('legacy-speaker');
  expect((await write({ revision: initial.sheet.revision, overrides: { 甲: 'new' } })).status).toBe(200);
  const result = await (await read()).json();
  expect(result.sheet.rows).toEqual(initial.sheet.rows);
  expect(result.overrides).toEqual({ 甲: 'new' });
  expect(await (await GET(request(owner, undefined, true), ctx)).json()).toEqual({
    overrides: { 甲: 'new' },
  });
  expect((await write({ revision: result.sheet.revision, overrides: {} })).status).toBe(200);
  expect((await (await read()).json()).sheet.rows[0].automatic).toBe('legacy-speaker');
  expect(await listAssetsByType(id, 'shot-audio')).toEqual(before);
});
it('permits edits without granting spend and checks membership again on save', async () => {
  const { id, read, write, owner, editor, reader, stranger, ctx } = setup();
  expect((await GET(new Request('http://localhost/'), ctx)).status).toBe(401);
  expect((await read(stranger)).status).toBe(403);
  for (const [user, edit, spend] of [
    [owner, true, true],
    [editor, true, false],
    [reader, false, false],
  ] as const) {
    const doc = await (await read(user)).json();
    expect(doc.sheet).toMatchObject({ edit, spend });
  }
  const body = { overrides: { 甲: 'quiet' } };
  expect((await write(body, reader)).status).toBe(403);
  expect((await write(body, editor)).status).toBe(200);
  db.prepare('DELETE FROM project_collaborators WHERE project_id=? AND user_id=?').run(id, editor);
  expect((await write(body, editor)).status).toBe(403);
});
it('allows only one of two concurrent saves and refuses malformed overwrites', async () => {
  const { read, write } = setup();
  const { sheet } = await (await read()).json();
  const writes = await Promise.all(
    ['first', 'second'].map((v) => write({ revision: sheet.revision, overrides: { 甲: v } })),
  );
  expect(writes.map((r) => r.status).sort()).toEqual([200, 409]);
  const before = await (await read()).json();
  for (const overrides of [null, undefined, [], { 甲: '' }, { 乙: 4 }])
    expect((await write({ overrides })).status).toBe(400);
  expect(await (await read()).json()).toEqual(before);
});
it('rolls back removal when writing a replacement fails, and protects unreadable choices', async () => {
  const { read, write, id } = setup();
  expect((await write({ overrides: { 甲: 'kept' } })).status).toBe(200);
  db.exec(
    "CREATE TEMP TRIGGER voice_shelf_test BEFORE INSERT ON project_assets WHEN NEW.type='voice-overrides' BEGIN SELECT RAISE(ABORT,'test only'); END",
  );
  try {
    expect((await write({ overrides: { 甲: 'new' } })).status).toBe(503);
    expect((await (await read()).json()).overrides).toEqual({ 甲: 'kept' });
  } finally {
    db.exec('DROP TRIGGER voice_shelf_test');
  }
  db.prepare("UPDATE project_assets SET data='bad' WHERE type='voice-overrides' AND project_id=?").run(id);
  expect((await read()).status).toBe(503);
  expect((await write({ overrides: {} })).status).toBe(503);
});
it('treats names that coincide with inherited properties as ordinary speakers', () => {
  for (const name of ['constructor', 'toString', '__proto__']) {
    expect(typeof effectiveVoice(name, { overrides: {} })).toBe('string');
    const { map } = resolveWithCast([name], {});
    expect(typeof map.get(name)).toBe('string');
  }
});
