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
import { GET as readSources, PATCH as saveSource } from '@/app/api/projects/[id]/historical-sources/route';
import { shotOrigins, setShotOrigin } from '@/lib/repos/shot-origins';
import { citationState, type EvidenceIndex } from '@/lib/historical-sources';
async function story() {
  const t = await fixture();
  expect((await t.save(t.item)).status).toBe(200);
  const url = 'http://localhost/api/projects/' + t.id + '/historical-sources';
  const ctx = { params: Promise.resolve({ id: t.id }) };
  const get = () => readSources(new Request(url), ctx);
  const read = async () => {
    const res = await get();
    expect(res.status).toBe(200);
    return (await res.json()) as EvidenceIndex;
  };
  const patch = (body: unknown) =>
    saveSource(new Request(url, { method: 'PATCH', body: JSON.stringify(body) }), ctx);
  const script = (narration: string) => ({
    shots: [
      { shotNumber: 1, narration },
      { shotNumber: 2, narration: '沿河向南' },
    ],
  });
  await createAsset({ projectId: t.id, type: 'script', name: '剧本', data: script('古桥建于明代') });
  await createAsset({ projectId: t.id, type: 'script', name: 'script-en', data: script('Translation') });
  await createAsset({
    projectId: t.id,
    type: 'storyboard',
    name: '古桥',
    shotNumber: 1,
    mediaUrls: [serveFilePathUrl(t.path)],
  });
  const origins = () => shotOrigins(t.id, t.owner, true);
  expect((await read()).targets.map((x) => x.kind)).toEqual(['line', 'line']);
  const [board] = (await origins()).entries;
  await setShotOrigin(t.id, t.owner, { ...board, origin: 'restored' });
  const { targets, places } = await read();
  expect(targets).toHaveLength(3);
  const line = targets.find((x) => x.kind === 'line' && x.shot === 1)!;
  const picture = targets.find((x) => x.kind === 'reconstruction')!;
  expect(line.label).toContain('古桥建于明代');
  const ref = {
    location: places[0].location,
    placeRevision: places[0].revision,
    era: '明代',
    source: '《青石镇地方志》',
    locator: '卷五 第八页',
    verified: false,
    target: line.binding,
    revision: 0,
  };
  const update = (value: unknown) =>
    db
      .prepare("UPDATE project_assets SET data=? WHERE project_id=? AND name='剧本'")
      .run(JSON.stringify(value), t.id);
  return { ...t, script, get, patch, read, origins, picture, line, ref, update };
}
describe('史料引用索引', () => {
  it('同地标不同年代的出处独立，修改旁白只使对应引用待复核', async () => {
    const t = await story();
    expect((await t.patch({ ...t.ref, verified: true })).status).toBe(200);
    expect(
      (await t.patch({ ...t.ref, era: '清代', locator: '卷七 第六页', target: t.picture.binding })).status,
    ).toBe(200);
    const first = await t.read();
    expect(first.citations.map((x) => citationState(x, first)).sort()).toEqual(['checked', 'pending']);
    t.update(t.script('古桥始建年代待考'));
    const now = await t.read();
    expect(
      citationState(
        now.citations.find((x) => x.era === '明代')!,
        now,
      ),
    ).toBe('stale');
    expect(
      citationState(
        now.citations.find((x) => x.era === '清代')!,
        now,
      ),
    ).toBe('pending');
    expect((await t.patch(t.ref)).status).toBe(409);
    const old = now.citations.find((x) => x.era === '明代')!;
    expect(
      (
        await t.patch({
          ...old,
          target: now.targets.find((x) => x.kind === 'line' && x.shot === 1)!.binding,
          verified: false,
        })
      ).status,
    ).toBe(200);
    const again = await t.read();
    expect(again.citations.map((x) => citationState(x, again))).toEqual(['pending', 'pending']);
    expect(JSON.stringify(again)).not.toMatch(/serve-file|original.jpg|Translation/);
  });
  it('同路径换图或撤销复原分类不能继承已核实结果', async () => {
    const t = await story();
    expect((await t.patch({ ...t.ref, target: t.picture.binding, verified: true })).status).toBe(200);
    writeFileSync(t.path, 'another');
    const changed = await t.read();
    expect(citationState(changed.citations[0], changed)).toBe('stale');
    expect(changed.targets.some((x) => x.kind === 'reconstruction')).toBe(false);
    expect((await t.patch(changed.citations[0])).status).toBe(409);
  });
  it('更新景点资料后不沿用旧审校，重复镜号不猜测，越权和跨项目写入被拒绝', async () => {
    const t = await story();
    const outside = await story();
    expect((await outside.patch(t.ref)).status).toBe(409);
    actor.sub = t.viewer;
    expect((await t.patch(t.ref)).status).toBe(403);
    db.prepare("UPDATE project_collaborators SET role='editor' WHERE project_id=? AND user_id=?").run(
      t.id,
      t.viewer,
    );
    expect((await t.read()).canVerify).toBe(false);
    expect((await t.patch({ ...t.ref, verified: true })).status).toBe(403);
    expect((await t.patch(t.ref)).status).toBe(200);
    actor.sub = t.owner;
    const v = (await t.read()).citations[0];
    expect(
      (await t.save({ ...t.item, id: v.location, revision: v.placeRevision, aliases: ['古桥'] })).status,
    ).toBe(200);
    const data = await t.read();
    expect(citationState(v, data)).toBe('stale');
    expect((await t.patch(v)).status).toBe(409);
    t.update({
      shots: [
        { shotNumber: 1, narration: '古桥' },
        { shotNumber: 1, narration: '新桥' },
      ],
    });
    expect((await t.read()).targets.some((x) => x.kind === 'line')).toBe(false);
    actor.sub = nanoid();
    expect((await t.get()).status).toBe(403);
  });
  it('登记只接收有效出处，竞争更新只允许一次，级联清理', async () => {
    const t = await story();
    for (const value of [
      { source: 'https://example.invalid' },
      { era: ' ' },
      { locator: 'phone 123456789' },
      { source: 'x'.repeat(190) },
      { verified: 1 },
    ]) {
      expect((await t.patch({ ...t.ref, ...value })).status).toBe(400);
    }
    const result = await (await t.patch(t.ref)).json();
    expect((await Promise.all([t.patch(result), t.patch(result)])).map((x) => x.status).sort()).toEqual([
      200, 409,
    ]);
    expect(await deleteProjectCascade(t.id, t.owner)).toBe(true);
    expect(db.prepare('SELECT * FROM project_citations WHERE project_id=?').all(t.id)).toHaveLength(0);
  });
});
