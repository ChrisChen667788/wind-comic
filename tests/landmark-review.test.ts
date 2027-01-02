import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
import { GET as menu, POST } from '@/app/api/projects/[id]/landmarks/route';
import { regionAt, type LandmarkMenu, type LandmarkPair } from '@/lib/landmark-review';
async function compare() {
  const t = await fixture();
  expect((await t.save(t.item)).status).toBe(200);
  const url = 'http://localhost/api/projects/' + t.id + '/landmarks';
  const ctx = { params: Promise.resolve({ id: t.id }) };
  const get = (query = '') => menu(new Request(url + query), ctx);
  const post = (body: unknown) => POST(new Request(url, { method: 'POST', body: JSON.stringify(body) }), ctx);
  const list = async () => (await (await get()).json()) as LandmarkMenu;
  const board = t.path + '.jpeg';
  await sharp({ create: { width: 80, height: 48, channels: 3, background: '#664422' } })
    .withExif({ IFD0: { Artist: 'Private studio' } })
    .jpeg()
    .toFile(board);
  await createAsset({
    projectId: t.id,
    type: 'storyboard',
    name: '复原',
    shotNumber: 3,
    mediaUrls: [serveFilePathUrl(board), 'https://example.invalid/image.jpg'],
  });
  const rights = async () =>
    (await projectRights(t.id, 'internal')).rows.find((x) => x.kind === 'storyboard' && x.slot === 1)!;
  const grant = async (expires = '') =>
    setRights(t.id, { ...(await rights()), scope: 'internal', source: '出品方', expires });
  expect((await list()).boards).toHaveLength(0);
  expect(await grant()).toBe(200);
  const { places, boards } = await list();
  expect(places).toHaveLength(1);
  expect(boards).toHaveLength(1);
  const query =
    '?' +
    new URLSearchParams({
      location: places[0].location,
      revision: String(places[0].revision),
      board: boards[0].board,
    });
  const res = await get(query);
  expect(res.status).toBe(200);
  expect(res.headers.get('Cache-Control')).toContain('no-store');
  const pair: LandmarkPair = await res.json();
  const body = {
    ...pair.anchor,
    reference: regionAt(10, 30),
    render: regionAt(40, 35),
    comment: '桥孔少一个，拱顶应上移。',
  };
  return { ...t, board, get, grant, post, list, query, pair, body };
}
describe('地标实景和生成分镜复核', () => {
  it('双图去除 EXIF，记录不含路径或图片，按两张原图精确定位', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const t = await compare();
    for (const src of [t.pair.reference, t.pair.render]) {
      expect(src).toMatch(/^data:image\/webp;base64,/);
      const info = await sharp(Buffer.from(src.split(',')[1], 'base64')).metadata();
      expect(info.exif).toBeUndefined();
    }
    const note = await t.post({
      ...t.body,
      reference: { ...t.body.reference, extra: 'private' },
      title: '假地点',
    });
    expect(note.status).toBe(201);
    const { notes } = await t.list();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ ...t.body, title: '青石镇 · 望月桥' });
    expect(JSON.stringify(notes)).not.toMatch(/serve-file|private|example.invalid|base64|original.jpg/);
    expect((await (await t.get(t.query)).json()).anchor.binding).toBe(notes[0].binding);
    expect(fetch).not.toHaveBeenCalled();
    expect(await deleteProjectCascade(t.id, t.owner)).toBe(true);
    expect(
      db.prepare('SELECT note_id FROM project_landmark_reviews WHERE project_id=?').get(t.id),
    ).toBeUndefined();
  });
  it('原路径发生换片时不把旧圈选标到新画面上', async () => {
    const t = await compare();
    expect((await t.post(t.body)).status).toBe(201);
    await sharp({ create: { width: 80, height: 48, channels: 3, background: '#ccaabb' } })
      .jpeg()
      .toFile(t.board);
    const updated = await (await t.get(t.query)).json();
    expect(updated.anchor.binding).not.toBe(t.body.binding);
    expect((await t.post(t.body)).status).toBe(409);
    expect((await t.list()).notes[0].binding).toBe(t.body.binding);
    writeFileSync(t.path, 'expired');
    expect((await t.get(t.query)).status).toBe(409);
  });
  it('授权过期后禁止继续查看画面或保存标注', async () => {
    const t = await compare();
    expect(await t.grant('2020-01-01')).toBe(200);
    expect((await t.get(t.query)).status).toBe(409);
    expect((await t.post(t.body)).status).toBe(409);
    expect((await t.list()).boards).toHaveLength(0);
  });
  it('更改资料版本后拒绝旧引用，不允许跨项目、越权编辑或越界圈选', async () => {
    const t = await compare();
    expect(regionAt(0, 100)).toEqual({ x: 0, y: 90, w: 10, h: 10 });
    expect((await t.post({ ...t.body, render: { x: 91, y: 80, w: 10, h: 10 } })).status).toBe(400);
    expect((await t.post({ ...t.body, comment: 'https://example.invalid' })).status).toBe(400);
    const other = await compare();
    expect((await other.get(t.query)).status).toBe(409);
    expect((await other.post(t.body)).status).toBe(409);
    actor.sub = t.viewer;
    expect((await t.list()).editable).toBe(false);
    expect((await t.post(t.body)).status).toBe(403);
    actor.sub = nanoid();
    expect((await t.get(t.query)).status).toBe(403);
    actor.sub = t.owner;
    expect(
      (await t.save({ ...t.item, id: t.body.location, revision: t.body.revision, aliases: ['古桥'] })).status,
    ).toBe(200);
    expect((await t.get(t.query)).status).toBe(409);
    expect((await t.post(t.body)).status).toBe(409);
  });
});
