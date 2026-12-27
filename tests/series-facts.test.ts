import { expect, it } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { GET, PATCH } from '@/app/api/series/[id]/facts/route';
import { signToken } from '@/app/api/auth/lib';
import { deleteProjectCascade, deleteProject } from '@/lib/repos/project-repo';
import { reviseFacts, validFact, type SeriesFact } from '@/lib/series-facts';
const first: SeriesFact = { kind: '人物关系', key: '主角的姐姐', value: '小南', from: 1, to: 5 };
it('splits only the covered intervals of the same person and keeps both sides', () => {
  const earlier = [
    first,
    { ...first, key: '另一人', value: '林海' },
    { ...first, kind: '年代' as const, value: '1920' },
  ];
  const revised = reviseFacts(earlier, { ...first, value: '阿南', from: 2, to: 3 });
  expect(
    revised.filter((r) => r.kind === first.kind && r.key === first.key).map((f) => [f.from, f.to, f.value]),
  ).toEqual([
    [1, 1, '小南'],
    [2, 3, '阿南'],
    [4, 5, '小南'],
  ]);
  expect(revised).toContainEqual(earlier[1]);
  expect(revised).toContainEqual(earlier[2]);
  expect(earlier[0]).toEqual(first);
});
it('handles multiple earlier revisions as one continuous interval', () => {
  let current = [first];
  for (let n = 1; n <= 5; n++) current = reviseFacts(current, { ...first, value: '名' + n, from: n, to: n });
  const facts = reviseFacts(current, { ...first, from: 2, to: 4 });
  expect(facts.map((x) => x.value)).toEqual(['名1', '小南', '名5']);
  expect(reviseFacts(facts, facts[1], true).map((x) => x.value)).toEqual(['名1', '名5']);
});
it.each([
  { from: 0 },
  { from: 1.5 },
  { from: 6 },
  { to: Infinity },
  { key: ' ' },
  { value: '字'.repeat(501) },
  { kind: 'name' },
])('rejects invalid fact %#', (p) => expect(validFact({ ...first, ...p })).toBe(false));
function setup() {
  const owner = nanoid(),
    other = nanoid(),
    series = nanoid();
  for (const user of [owner, other])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','editor','member',?)",
    ).run(user, user + '@example.invalid', now());
  function create(uid: string, episode: number) {
    const id = nanoid();
    db.prepare(
      "INSERT INTO projects(id,user_id,title,status,created_at,updated_at,series_id,episode_number) VALUES(?,?,'Test','draft',?,?,?,?)",
    ).run(id, uid, now(), now(), series, episode);
    return id;
  }
  const ids = [1, 2, 3, 4, 5].map((n) => create(owner, n));
  const call = (user: string, body?: unknown) => {
    const handler = body ? PATCH : GET;
    return handler(
      new Request('http://localhost/', {
        method: body ? 'PATCH' : 'GET',
        body: JSON.stringify(body),
        headers: user ? { authorization: 'Bearer ' + signToken({ id: user, role: 'user' }) } : {},
      }),
      { params: Promise.resolve({ id: series }) },
    );
  };
  return { owner, other, ids, call, create, series };
}
it('isolates owners even with the same series id, and checks the requested episodes', async () => {
  const { call, owner, other, create } = setup();
  const set = { revision: 0, action: 'set', fact: first };
  expect((await call('')).status).toBe(401);
  expect((await call(other, set)).status).toBe(404);
  expect((await call(owner, set)).status).toBe(200);
  create(other, 1);
  expect((await (await call(other)).json()).facts).toEqual([]);
  expect((await call(other, set)).status).toBe(400);
  expect((await call(other, { ...set, fact: { ...first, to: 1 } })).status).toBe(200);
  expect((await (await call(owner)).json()).facts).toEqual([first]);
});
it('rejects stale writes, survives a partial delete and clears data at the last episode', async () => {
  const { owner, ids, call, series } = setup();
  const set = { revision: 0, action: 'set', fact: first };
  const writes = await Promise.all([call(owner, set), call(owner, set)]);
  expect(writes.map((x) => x.status).sort()).toEqual([200, 409]);
  expect(
    (await call(owner, { ...set, revision: 1, fact: { ...first, from: 3, value: '小安' } })).status,
  ).toBe(200);
  expect((await call(owner, { ...set, revision: 2, action: 'remove' })).status).toBe(409);
  expect((await (await call(owner)).json()).facts).toEqual([
    { ...first, to: 2 },
    { ...first, from: 3, value: '小安' },
  ]);
  for (const id of ids.slice(0, 4)) expect(await deleteProjectCascade(id, owner)).toBe(true);
  expect((await (await call(owner)).json()).facts).toHaveLength(2);
  expect(await deleteProject(ids[4], owner)).toBe(true);
  expect(db.prepare('SELECT 1 FROM series_facts WHERE series_id=?').get(series)).toBeUndefined();
});
