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
import { findLocations, locationSpec, type LocationCard } from '@/lib/location-cards';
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
describe('Documentary location cards', () => {
  it('keeps namesakes apart, filters by district and alias, and scopes the source to editors', async () => {
    const { item, read, save, list, viewer, id, owner } = await fixture();
    expect(list.photos).toHaveLength(1);
    expect(list.photos[0].source).toBe('馆藏编号一');
    expect((await save(item)).status).toBe(200);
    expect((await save({ ...item, area: '海滨区' })).status).toBe(200);
    expect((await save(item)).status).toBe(409);
    const current = await (await read()).json();
    expect(findLocations(current.cards, '月桥')).toHaveLength(2);
    expect(findLocations(current.cards, '月桥 海滨')).toHaveLength(1);
    expect(findLocations(current.cards, 'WÀNG 青石')[0].area).toBe('青石镇');
    actor.sub = viewer;
    expect((await save(item)).status).toBe(403);
    const visible = await (await read()).json();
    expect(visible.editable).toBe(false);
    expect(JSON.stringify(visible)).not.toMatch(/馆藏编号一|example.invalid|original.jpg|serve-file/);
    actor.sub = nanoid();
    expect((await read()).status).toBe(403);
    actor.sub = '';
    expect((await read()).status).toBe(401);
    expect(await deleteProjectCascade(id, owner)).toBe(true);
    expect(db.prepare('SELECT 1 FROM project_locations WHERE project_id=?').get(id)).toBeUndefined();
  });
  it('does not fetch remote media, removes private metadata and detects a file replaced in place', async () => {
    const { item, read, save, path } = await fixture();
    const outside = vi.fn(() => {
      throw Error('network disabled');
    });
    vi.stubGlobal('fetch', outside);
    const { id, revision } = await (await save(item)).json();
    const image = () => read('?photo=' + id + '&revision=' + revision);
    const photo = await image();
    expect(photo.status).toBe(200);
    expect(photo.headers.get('cache-control')).toContain('no-store');
    const meta = await sharp(Buffer.from(await photo.arrayBuffer())).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.exif).toBeUndefined();
    await sharp({ create: { width: 32, height: 32, channels: 3, background: '#cc6655' } })
      .png()
      .toFile(path);
    expect((await image()).status).toBe(409);
    expect((await save({ ...item, id, revision })).status).toBe(409);
    writeFileSync(path, 'not a real image');
    expect((await save({ ...item, name: '假图' })).status).toBe(409);
    expect(outside).not.toHaveBeenCalled();
  });
  it('rejects stale edits, stale preview URLs and revoked rights', async () => {
    const { id, item, read, save } = await fixture();
    const saved = await (await save(item)).json();
    const edit = { ...item, ...saved, pronunciation: 'wàng yuè' };
    expect((await save(edit)).status).toBe(200);
    expect((await save(edit)).status).toBe(409);
    expect((await read('?photo=' + saved.id + '&revision=1')).status).toBe(409);
    expect(
      await setRights(id, { ...item.photo, expires: '2021-01-01', source: '变更', scope: 'public' }),
    ).toBe(200);
    expect((await read('?photo=' + saved.id + '&revision=2')).status).toBe(409);
    expect((await save({ ...edit, revision: 2 })).status).toBe(409);
  });
  it('refuses another project’s photo and rejects untrusted or ambiguous fields', async () => {
    const first = await fixture(),
      second = await fixture();
    expect((await second.save(first.item)).status).toBe(409);
    for (const invalid of [
      { name: 'https://example.invalid' },
      { date: '2024-02-30' },
      { date: '' },
      { aliases: ['别名', '别名'] },
      { aliases: [7] },
      { area: '13700000000' },
      { season: 'other' },
      { pronunciation: null },
      { photo: null },
    ])
      expect(locationSpec({ ...first.item, ...invalid })).toBeNull();
    const v = locationSpec({
      ...first.item,
      privateContact: 'omit',
      photo: { ...first.item.photo, privateId: 'omit' },
    }) as LocationCard;
    expect(v.name).toBe(first.item.name);
    expect(JSON.stringify(v)).not.toContain('omit');
  });
});
