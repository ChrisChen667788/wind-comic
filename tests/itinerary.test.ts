import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { createAsset } from '@/lib/repos/asset-repo';
import { createProject, deleteProjectCascade } from '@/lib/repos/project-repo';
import { projectRights, setRights } from '@/lib/repos/asset-rights';
import { serveFilePathUrl } from '@/lib/serve-file-sign';
import { GET, PATCH } from '@/app/api/projects/[id]/locations/route';
const actor = vi.hoisted(() => ({ sub: '' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => actor }));
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
});
async function fixture() {
  const owner = nanoid(),
    viewer = nanoid();
  actor.sub = owner;
  for (const uid of [owner, viewer])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','test','member',?)",
    ).run(uid, uid + '@example.invalid', now());
  const { id } = await createProject({ userId: owner, title: '清晨山村' });
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'viewer',?)",
  ).run(nanoid(), id, viewer, now());
  const root = mkdtempSync(join(tmpdir(), 'locations-'));
  dirs.push(root);
  const path = join(root, 'original.jpg');
  await sharp({ create: { width: 72, height: 36, channels: 3, background: '#338899' } })
    .withExif({ IFD0: { Artist: 'Private photographer' } })
    .jpeg()
    .toFile(path);
  await createAsset({
    projectId: id,
    type: 'scene',
    name: '桥头',
    mediaUrls: [serveFilePathUrl(path), 'https://example.invalid/scene.jpg'],
  });
  const [photo] = (await projectRights(id, 'public')).rows.filter((r) => r.slot === 1);
  const grant = (expires = '') => setRights(id, { ...photo, source: '馆藏编号一', scope: 'public', expires });
  expect(await grant()).toBe(200);
  const ctx = { params: Promise.resolve({ id }) },
    url = 'http://localhost/api/projects/' + id + '/locations';
  const read = (query = '') => GET(new Request(url + query), ctx);
  const save = (body: unknown) =>
    PATCH(new Request(url, { method: 'PATCH', body: JSON.stringify(body) }), ctx);
  const list = await (await read()).json();
  const item = {
    name: '望月桥',
    aliases: ['月桥'],
    area: '青石镇',
    date: '2024-02-29',
    season: '春',
    pronunciation: 'wàng yuè qiáo',
    revision: 0,
    photo: list.photos[0],
  };
  return { item, read, save, list, path, owner, viewer, id };
}
import { GET as itinerary, PUT } from '@/app/api/projects/[id]/itinerary/route';
import { routeIssues, cutaway, type TripReview } from '@/lib/itinerary';
async function tour() {
  const t = await fixture();
  expect((await t.save(t.item)).status).toBe(200);
  expect((await t.save({ ...t.item, area: '河湾镇' })).status).toBe(200);
  for (const n of [3, 1, 2]) {
    await createAsset({
      projectId: t.id,
      type: 'storyboard',
      name: '画面',
      shotNumber: n,
      mediaUrls: [serveFilePathUrl(t.path)],
    });
  }
  const url = 'http://localhost/api/projects/' + t.id + '/itinerary';
  const ctx = { params: Promise.resolve({ id: t.id }) };
  const get = () => itinerary(new Request(url), ctx);
  const current = async () => {
    const r = await get();
    expect(r.status).toBe(200);
    return (await r.json()) as TripReview;
  };
  const put = (value: unknown) => PUT(new Request(url, { method: 'PUT', body: JSON.stringify(value) }), ctx);
  const initial = await current();
  const stops = initial.places.map((p, i) => ({
    id: 'visit-' + i,
    location: p.location,
    revision: p.revision,
  }));
  const [a, b, c] = initial.boards;
  const assignments = [
    { board: a.board, stop: stops[0].id },
    { board: b.board, stop: cutaway },
    { board: c.board, stop: stops[1].id },
  ];
  return { ...t, get, current, put, initial, plan: { ...initial, stops, assignments } };
}
const check = (v: TripReview) => routeIssues(v, v);
describe('按人工行程核对分镜', () => {
  it('只认人工录入，同名站点、过场和相邻互换分别处理', async () => {
    const { initial, plan, put, current } = await tour();
    expect(check(initial)[0]).toContain('尚未提供行程表');
    expect(initial.places).toHaveLength(2);
    expect(initial.places[0].title).not.toBe(initial.places[1].title);
    expect(initial.boards.map((b) => b.shot)).toEqual([1, 2, 3]);
    expect(JSON.stringify(initial)).not.toMatch(/serve-file|example.invalid|馆藏编号/);
    expect(check(plan)).toEqual([]);
    expect((await put({ ...plan, stops: plan.stops.slice().reverse() })).status).toBe(200);
    const edited = await current();
    expect(check(edited)).toHaveLength(1);
    expect(check(edited)[0]).toMatch(/倒序.*镜头 1.*镜头 3/);
    expect(edited.boards).toEqual(initial.boards);
    expect(edited.assignments).toEqual(plan.assignments);
  });
  it('重复访问同一地点时，第二次需要单独分配，不把漏站算齐', async () => {
    const { plan, put, current } = await tour();
    plan.stops.push({ ...plan.stops[0], id: 'end' });
    expect(check(plan)).toEqual([expect.stringContaining('缺少镜头 · 第 3 站')]);
    plan.assignments[1].stop = plan.stops[1].id;
    plan.assignments[2].stop = 'end';
    expect((await put(plan)).status).toBe(200);
    expect(check(await current())).toEqual([]);
    expect(check({ ...plan, assignments: plan.assignments.slice(1) })).toHaveLength(2);
  });
  it('分镜改号后再核顺序，换版后的旧分配不能无声转移', async () => {
    const { plan, put, current, id, path } = await tour();
    expect((await put(plan)).status).toBe(200);
    const before = await current();
    db.prepare('UPDATE project_assets SET shot_number=4 WHERE project_id=? AND shot_number=1').run(id);
    expect((await put(before)).status).toBe(409);
    expect(check(await current())[0]).toMatch(/镜头 3.*镜头 4/);
    db.prepare('UPDATE project_assets SET created_at=? WHERE project_id=? AND shot_number=4').run(
      '2000-01-01',
      id,
    );
    await createAsset({
      projectId: id,
      type: 'storyboard',
      name: '重做',
      shotNumber: 4,
      mediaUrls: [serveFilePathUrl(path)],
    });
    const next = await current();
    expect(check(next)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('镜头 4 尚未指定'),
        expect.stringContaining('换版或移除'),
        expect.stringContaining('缺少镜头'),
      ]),
    );
    expect((await put(next)).status).toBe(400);
  });
  it('资料修订须重新确认，跨项目、重名键、重复指派、伪造站点与超量输入禁止写入', async () => {
    const t = await tour();
    const { plan } = t;
    const other = await tour();
    actor.sub = t.owner;
    for (const delta of [
      { stops: [...plan.stops, plan.stops[1]] },
      { stops: other.plan.stops },
      { assignments: [plan.assignments[0], plan.assignments[0]] },
      { assignments: [{ ...plan.assignments[0], stop: 'guess' }] },
      { assignments: other.plan.assignments },
      { stops: Array(201).fill(plan.stops[0]) },
    ])
      expect((await t.put({ ...plan, ...delta })).status).toBe(400);
    expect((await t.put(plan)).status).toBe(200);
    const before = await t.current();
    const place = (await (await t.read()).json()).cards[0];
    expect(
      (await t.save({ ...t.item, id: place.id, area: place.area, revision: 1, aliases: ['木桥'] })).status,
    ).toBe(200);
    expect((await t.put(before)).status).toBe(409);
    expect(check(await t.current())[0]).toContain('资料已变更');
  });
  it('只读成员不可写，协作冲突仅一个成功，删除项目清除行程', async () => {
    const t = await tour();
    actor.sub = t.viewer;
    expect((await t.current()).editable).toBe(false);
    expect((await t.put(t.plan)).status).toBe(403);
    actor.sub = nanoid();
    expect((await t.get()).status).toBe(403);
    actor.sub = t.owner;
    expect((await Promise.all([t.put(t.plan), t.put(t.plan)])).map((x) => x.status).sort()).toEqual([
      200, 409,
    ]);
    expect(await deleteProjectCascade(t.id, t.owner)).toBe(true);
    expect(db.prepare('SELECT 1 FROM project_itineraries WHERE project_id=?').get(t.id)).toBeUndefined();
  });
});
