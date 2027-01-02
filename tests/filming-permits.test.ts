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
import { GET as report, PATCH as patch } from '@/app/api/projects/[id]/filming-permits/route';
import { permitTiming, type PermitReport } from '@/lib/filming-permits';
const offset = (today: string, n: number) =>
  new Date(Date.parse(today) + 86400000 * n).toISOString().slice(0, 10);
async function filming() {
  const t = await fixture(),
    ctx = { params: Promise.resolve({ id: t.id }) };
  const url = 'http://localhost/api/projects/' + t.id + '/filming-permits';
  await createAsset({
    projectId: t.id,
    type: 'storyboard',
    name: '桥拱',
    shotNumber: 8,
    version: 3,
    mediaUrls: [serveFilePathUrl(t.path)],
  });
  const rights = async () => (await projectRights(t.id, 'public')).rows.find((x) => x.kind === 'storyboard')!;
  const grant = async (expires: string) =>
    setRights(t.id, { ...(await rights()), source: '地方馆藏', scope: 'public', expires });
  const read = async (purpose = 'public') => {
    const res = await report(new Request(url + '?purpose=' + purpose), ctx);
    expect(res.status).toBe(200);
    return (await res.json()) as PermitReport;
  };
  const save = (v: unknown) => patch(new Request(url, { method: 'PATCH', body: JSON.stringify(v) }), ctx);
  const { today } = await read();
  expect(await grant(offset(today, 21))).toBe(200);
  const row = async (purpose = 'public') => (await read(purpose)).rows.find((x) => x.kind === 'storyboard')!;
  const base = { ...(await row()), record: '档案甲', status: 'allowed', expires: offset(today, 7) };
  return { ...t, save, read, row, today, base, grant };
}
describe('拍摄许可和素材授权', () => {
  it('显示镜号版本附件，按用途分离授权和拍摄许可，临期包含当天', async () => {
    const t = await filming();
    expect(await t.row()).toMatchObject({ shot: 8, version: 3, slot: 1, permit: 'pending', state: 'ok' });
    expect((await t.save(t.base)).status).toBe(200);
    const active = await t.row();
    expect(active).toMatchObject({
      permit: 'allowed',
      expires: offset(t.today, 21),
      deadline: offset(t.today, 7),
    });
    expect(permitTiming(active, t.today, 7)).toEqual({ remaining: 7, blocked: false, due: true });
    expect(permitTiming(active, t.today, 6).due).toBe(false);
    const commercial = await t.row('commercial');
    expect(commercial.state).toBe('limited');
    expect(permitTiming(commercial, t.today, 30).blocked).toBe(true);
    expect((await t.save({ ...t.base, permitRevision: 1, expires: t.today })).status).toBe(200);
    expect(permitTiming(await t.row(), t.today, 7).remaining).toBe(0);
    expect((await t.save({ ...t.base, permitRevision: 2, expires: offset(t.today, -1) })).status).toBe(200);
    const stale = await t.row();
    expect(stale.permit).toBe('expired');
    expect(permitTiming(stale, t.today, 30)).toEqual({ remaining: 21, blocked: true, due: true });
  });
  it('授权续期、换源需复核，保留原期限且旧请求不能复用', async () => {
    const t = await filming();
    expect((await t.save(t.base)).status).toBe(200);
    const previous = await t.row();
    expect(await t.grant('')).toBe(200);
    expect((await t.row()).permit).toBe('stale');
    expect((await t.save({ ...t.base, permitRevision: 1 })).status).toBe(409);
    const renewed = await t.row();
    expect((await t.save({ ...renewed, status: 'exempt', record: '无需实拍', expires: '' })).status).toBe(
      200,
    );
    expect(permitTiming(await t.row(), t.today, 90)).toMatchObject({ remaining: null, blocked: false });
    db.prepare('UPDATE project_assets SET version=version+1 WHERE project_id=? AND shot_number=8').run(t.id);
    expect(await t.row()).toMatchObject({ state: 'changed', permit: 'stale', version: previous.version + 1 });
  });
  it('只向制片人展示依据，跨项目无效、拒绝格式错误、级联清理', async () => {
    const t = await filming();
    const other = await filming();
    expect((await other.save(t.base)).status).toBe(409);
    actor.sub = t.owner;
    for (const delta of [
      { record: 'https://example.invalid' },
      { status: 'random' },
      { expires: '2025-02-29' },
      { status: 'exempt' },
    ])
      expect((await t.save({ ...t.base, ...delta })).status).toBe(400);
    const conflict = await Promise.all([t.save(t.base), t.save(t.base)]);
    expect(conflict.map((x) => x.status).sort()).toEqual([200, 409]);
    actor.sub = t.viewer;
    expect(JSON.stringify(await t.read())).not.toMatch(/档案甲|地方馆藏|serve-file|example.invalid/);
    expect((await t.save(t.base)).status).toBe(403);
    db.prepare("UPDATE project_collaborators SET role='editor' WHERE project_id=? AND user_id=?").run(
      t.id,
      t.viewer,
    );
    expect((await t.save(t.base)).status).toBe(403);
    expect(await deleteProjectCascade(t.id, t.owner)).toBe(true);
    expect(db.prepare('SELECT 1 FROM project_filming_permits WHERE project_id=?').get(t.id)).toBeUndefined();
  });
});
