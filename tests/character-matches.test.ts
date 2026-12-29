import { it, expect, vi, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { POST } from '@/app/api/characters/matches/route';
import { POST as create, GET as list } from '@/app/api/characters/route';
import { createCharacter } from '@/lib/repos/character-repo';

afterEach(() => vi.unstubAllGlobals());
const image = '/api/serve-file?key=' + 'cd'.repeat(16);
function account() {
  const id = randomUUID();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','owner','member',?)",
  ).run(id, id + '@example.invalid', now());
  function request(body: unknown) {
    return new Request('http://localhost', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + signToken({ id, role: 'user' }) },
      body: JSON.stringify(body),
    });
  }
  function addProject(name: string) {
    const project = randomUUID();
    db.prepare(
      "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,?,'draft',?,?)",
    ).run(project, id, '旧片', now(), now());
    db.prepare(
      'INSERT INTO project_locked_characters(id,project_id,character_name,image_url,created_at) VALUES(?,?,?,?,?)',
    ).run(randomUUID(), project, name, image, now());
    return project;
  }
  async function find(name: string, aliases: string[] = [], images: string[] = []) {
    const r = await POST(request({ name, aliases, images }));
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toContain('no-store');
    return (await r.json()).matches;
  }
  return { id, request, find, addProject };
}
it('hides other owner libraries and locked project matches, with no media URLs in results', async () => {
  const one = account(),
    two = account();
  const project = one.addProject('小雨');
  const otherProject = two.addProject('小雨');
  const other = await createCharacter({ userId: two.id, name: '小雨', imageUrls: [image] });
  const r = await one.find('小雨', [], [image]);
  expect(r).toEqual([{ id: project, name: '小雨', reasons: ['同名', '参考图地址相同'], source: 'locked' }]);
  for (const forbidden of [image, other.id, otherProject, two.id])
    expect(JSON.stringify(r)).not.toContain(forbidden);
});
it('loads explicit aliases in both directions and handles name variants without merging', async () => {
  const a = account();
  const r = await create(a.request({ name: '林雲', aliases: [' 小雲 ', '小雲'] }));
  expect(r.status).toBe(201);
  const role = await r.json();
  expect(role.aliases).toEqual(['小雲']);
  expect(await a.find('小云')).toMatchObject([{ id: role.id, reasons: ['别名相符'] }]);
  expect(await a.find('林 · 云')).toMatchObject([{ id: role.id, reasons: ['同名'] }]);
  expect(await a.find('另一个人', ['林云'])).toMatchObject([{ id: role.id, reasons: ['别名相符'] }]);
  const rows = await (await list(a.request({}))).json();
  expect(rows).toHaveLength(1);
  expect(rows[0].name).toBe('林雲');
});
it('matches exact media reference without fetching it or stripping the query string', async () => {
  const a = account();
  const net = vi.fn();
  vi.stubGlobal('fetch', net);
  const url = 'https://example.invalid/preview?file=1';
  await createCharacter({ userId: a.id, name: '小江', imageUrls: [url] });
  expect(await a.find('宁宁', [], [url])).toMatchObject([{ name: '小江', reasons: ['参考图地址相同'] }]);
  expect(await a.find('宁宁', [], [url + '0'])).toEqual([]);
  expect(net).not.toHaveBeenCalled();
});
it('excludes stale library rows and invalid or empty references', async () => {
  const a = account();
  const r = await createCharacter({ userId: a.id, name: '小雨', imageUrls: [image] });
  db.prepare('UPDATE character_library SET stale=1 WHERE id=?').run(r.id);
  await createCharacter({ userId: a.id, name: '另一个人', imageUrls: ['data:image/png;base64,AAAA'] });
  expect(await a.find('小雨', [], [image, 'data:image/png;base64,AAAA'])).toEqual([]);
});
it('checks identity and validates alias limits before writing', async () => {
  const a = account();
  expect((await POST(new Request('http://localhost'))).status).toBe(401);
  expect((await POST(a.request({ name: '演员', images: [], aliases: [2] }))).status).toBe(400);
  expect((await create(a.request({ name: '演员', aliases: Array(13).fill('名字') }))).status).toBe(400);
  expect(await a.find('演员')).toEqual([]);
});
