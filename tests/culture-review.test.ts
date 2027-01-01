import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { readEditions, saveEdition } from '@/lib/repos/editions';
import { createAsset, updateAssetBySelector } from '@/lib/repos/asset-repo';
import { GET, PATCH } from '@/app/api/projects/[id]/culture-review/route';
import { cleanReview, cultureKinds, type ReviewPage } from '@/lib/culture-review';

const original = { shots: [{ shotNumber: 1, shotId: 'a', dialogue: '一里地。', narration: '旁白保密。' }] };
const translated = {
  shots: [{ shotNumber: 1, shotId: 'a', dialogue: 'Half a kilometre.', narration: 'Other line.' }],
};
const line = { key: 's:a/dialogue', category: 'unit' };
async function fixture(source = original, target = translated) {
  const id = randomUUID(),
    owner = randomUUID(),
    editor = randomUUID(),
    reader = randomUUID(),
    viewer = randomUUID(),
    stranger = randomUUID(),
    seat = randomUUID();
  for (const u of [owner, editor, reader, viewer, stranger])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','person','member',?)",
    ).run(u, u + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'Project','active',?,?)",
  ).run(id, owner, now(), now());
  const add = (user: string, role: string, key: string) =>
    db
      .prepare('INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,?,?)')
      .run(key, id, user, role, now());
  add(editor, 'editor', randomUUID());
  add(reader, 'commenter', seat);
  add(viewer, 'viewer', randomUUID());
  const ctx = { params: Promise.resolve({ id }) };
  const send = (user: string, body?: unknown) => {
    const token = user
      ? signToken(db.prepare('SELECT * FROM users WHERE id=?').get(user) as Parameters<typeof signToken>[0])
      : '';
    const req = new Request('http://localhost/api/projects/' + id + '/culture-review', {
      method: body === undefined ? 'GET' : 'PATCH',
      headers: user ? { authorization: 'Bearer ' + token } : {},
      body: JSON.stringify(body),
    });
    return body === undefined ? GET(req, ctx) : PATCH(req, ctx);
  };
  const read = async (user: string = owner): Promise<ReviewPage> => {
    const res = await send(user);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    return res.json();
  };
  await createAsset({ projectId: id, type: 'script', name: 'script', data: source });
  const generate = async () =>
    (await saveEdition(id, owner, 'en', { kind: 'generate', original: source, translated: target, apply: false })).edition;
  const finalize = async (edition: string) =>
    saveEdition(id, owner, 'en', {
      kind: 'finalize',
      revision: (await readEditions(id, owner)).revision,
      edition,
    });
  const edition = await generate();
  expect((await read()).entries).toEqual([]);
  await finalize(edition);
  const change = async (user: string, data: object, code = 200) => {
    const result = await send(user, { edition, revision: (await read(user)).revision, ...data });
    expect(result.status).toBe(code);
  };
  const assign = { action: 'assign', ...line, assignee: seat, question: 'Check units.' };
  const pass = { action: 'resolve', ...line, verdict: 'pass', comment: 'Local units verified.' };
  const approve = { action: 'approve' };
  async function signOff() {
    await change(owner, assign);
    await change(reader, pass);
    expect((await read()).entries[0].ready).toBe(false);
    await change(owner, approve);
    expect((await read()).entries[0].ready).toBe(true);
  }
  return {
    id,
    owner,
    editor,
    reader,
    viewer,
    stranger,
    seat,
    edition,
    add,
    send,
    read,
    generate,
    finalize,
    change,
    assign,
    pass,
    approve,
    signOff,
  };
}
it('restricts reviewers to assigned lines and strips questions from translation history', async () => {
  const f = await fixture();
  for (const u of ['', f.viewer, f.stranger]) {
    expect((await f.send(u)).status).toBe(u ? 403 : 401);
    expect((await f.send(u, f.assign)).status).toBe(u ? 403 : 401);
  }
  expect((await f.send(f.owner, null)).status).toBe(400);
  await f.change(f.owner, f.assign);
  await f.change(f.owner, { ...f.assign, category: 'region', assignee: 'owner', question: 'private prompt' });
  expect((await f.read(f.editor)).entries).toEqual([]);
  const limited = await f.read(f.reader);
  expect(limited.people).toEqual([]);
  expect(limited.entries[0].items).toHaveLength(1);
  expect(limited.entries[0].lines).toHaveLength(1);
  expect(JSON.stringify(limited)).not.toMatch(/Other line|旁白保密|private prompt/);
  expect(JSON.stringify(await readEditions(f.id, f.owner))).not.toContain('Check units.');
  await f.change(f.reader, f.assign, 403);
  await f.change(f.reader, f.approve, 403);
  await f.change(f.owner, f.pass, 403);
  await f.change(f.reader, { ...f.pass, category: 'region' }, 403);
});
it('requires all current decisions and a separate producer signoff', async () => {
  const f = await fixture();
  await f.change(f.owner, f.approve, 409);
  await f.change(f.owner, f.assign);
  await f.change(f.reader, { ...f.pass, verdict: 'change' });
  await f.change(f.owner, f.approve, 409);
  await f.change(f.reader, f.pass);
  await f.change(f.owner, f.approve);
  expect((await f.read()).entries[0].ready).toBe(true);
  await f.change(f.reader, { ...f.pass, verdict: 'change' });
  expect((await f.read()).entries[0].ready).toBe(false);
  await f.change(f.owner, f.assign);
  expect((await f.read()).entries[0].items[0]).toMatchObject({ verdict: 'open', comment: '' });
});
it('invalidates approval on withdrawal and does not reuse an invitation', async () => {
  const f = await fixture();
  await f.signOff();
  db.prepare('DELETE FROM project_collaborators WHERE id=?').run(f.seat);
  expect((await f.send(f.reader)).status).toBe(403);
  f.add(f.reader, 'commenter', randomUUID());
  expect((await f.read(f.reader)).entries).toEqual([]);
  expect((await f.read()).entries[0].ready).toBe(false);
  await f.change(f.owner, f.approve, 409);
  await f.change(f.owner, f.assign, 400);
});
it.each(['script', 'script-en'])('stops review when %s changes', async (name) => {
  const f = await fixture();
  await f.signOff();
  await updateAssetBySelector(
    f.id,
    { type: 'script', name },
    { data: { shots: [{ ...original.shots[0], dialogue: 'Changed.' }] } },
  );
  expect((await f.read()).entries[0]).toMatchObject({ ready: false, outdated: true });
  expect((await f.read(f.reader)).entries).toEqual([]);
  await f.change(f.owner, f.approve, 409);
});
it('holds approval on the same active edition only and rejects stale writes', async () => {
  const f = await fixture();
  const before = await f.read();
  await f.signOff();
  await f.change(f.owner, { ...f.assign, revision: before.revision }, 409);
  const next = await f.generate();
  expect((await f.read()).entries[0].ready).toBe(true);
  await f.finalize(next);
  expect((await f.read()).entries[0].ready).toBe(false);
  await f.finalize(f.edition);
  expect((await f.read()).entries[0]).toMatchObject({ ready: false, items: [] });
});
it('supports four separate questions on one sentence and rejects invalid changes', async () => {
  const f = await fixture();
  for (const category of Object.keys(cultureKinds)) await f.change(f.owner, { ...f.assign, category });
  for (const invalid of [
    { question: ' ' },
    { question: 'x'.repeat(281) },
    { category: 'constructor' },
    { key: 'not-in-script' },
    { assignee: f.viewer },
  ]) {
    await f.change(f.owner, { ...f.assign, ...invalid }, 400);
  }
  await f.change(f.reader, { ...f.pass, comment: '' }, 400);
  expect((await f.read()).entries[0].items).toHaveLength(4);
  const item = (await f.read()).entries[0].items[0];
  expect(() => cleanReview({ items: [item, item], approval: null })).toThrow();
});

const twoShots = {
  shots: [...original.shots, { shotId: 'b', shotNumber: 2, dialogue: '到了。', narration: '她停下。' }],
};
const twoTranslated = {
  shots: [...translated.shots, { shotId: 'b', shotNumber: 2, dialogue: 'Here.', narration: 'She stopped.' }],
};
function swap(story: typeof twoShots) {
  return { shots: [...story.shots].reverse().map((s, i) => ({ ...s, shotNumber: i + 1 })) };
}

it('suspends signoff after a working script changes shot order without changing the words', async () => {
  const f = await fixture(twoShots, twoTranslated);
  await f.signOff();
  await updateAssetBySelector(f.id, { type: 'script', name: 'script-en' }, { data: swap(twoTranslated) });
  expect((await f.read()).entries[0]).toMatchObject({ ready: false, outdated: true });
  expect((await f.read(f.reader)).entries).toHaveLength(0);
  expect((await readEditions(f.id, f.owner)).editions[0]).toMatchObject({ active: true, needsSync: true });
});

it('uses the newly finalized shot order for reviewers and delivery without rewriting translation history', async () => {
  const f = await fixture(twoShots, twoTranslated);
  await updateAssetBySelector(f.id, { type: 'script', name: 'script' }, { data: swap(twoShots) });
  const before = await readEditions(f.id, f.owner);
  expect(before.editions[0].lines.some((l) => l.issue)).toBe(false);
  expect((await f.read()).entries[0].outdated).toBe(true);
  expect(before.editions[0]).toMatchObject({ needsSync: true });
  await f.finalize(f.edition);
  const after = await readEditions(f.id, f.owner);
  expect(after.editions[0].lines).toEqual(before.editions[0].lines);
  expect(after.editions[0]).toMatchObject({ needsSync: false });
  const entry = (await f.read()).entries[0];
  expect(entry.outdated).toBe(false);
  expect(entry.lines.filter((l) => l.field === 'dialogue').map((l) => [l.shot, l.target])).toEqual([
    [1, 'Here.'],
    [2, 'Half a kilometre.'],
  ]);
  await f.signOff();
  const assigned = (await f.read(f.reader)).entries[0].lines;
  expect(assigned).toHaveLength(1);
  expect(assigned[0]).toMatchObject({ shot: 2, key: line.key });
});
