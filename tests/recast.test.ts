import { vi, it, expect } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { createAsset, updateAsset, getAsset } from '@/lib/repos/asset-repo';
import { loadShotCast, subjectsForShot } from '@/lib/character-refs';
import { GET, PATCH } from '@/app/api/projects/[id]/recast/route';
import { loadStoryLooks } from '@/lib/repos/series-look-repo';
const actor = vi.hoisted(() => ({ sub: 'recast-owner' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => actor }));
const src = 'https://example.invalid/replacement.png';
async function fixture() {
  const projectId = nanoid(),
    ctx = { params: Promise.resolve({ id: projectId }) };
  db.prepare(
    "INSERT OR IGNORE INTO users(id,email,password_hash,name,role,created_at) VALUES('recast-owner','recast@example.invalid','','editor','member',?)",
  ).run(now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,'recast-owner','Test','active',?,?)",
  ).run(projectId, now(), now());
  const shots = [1, 2, 3].map((n) => ({
    shotNumber: n,
    shotId: 'shot' + n,
    characters: n === 2 ? ['晚', '环'] : ['环'],
    speaker: '环',
    voiceId: 'speaker-1',
    dialogue: '环：别动',
    scriptSource: { scene: n === 3 ? 2 : 1 },
    duration: n === 3 ? undefined : 3,
  }));
  const script = await createAsset({ projectId, type: 'script', name: '剧本', data: { shots } });
  for (const shotNumber of [1, 2, 3])
    for (const type of ['video', 'storyboard', 'audio'])
      await createAsset({ projectId, type, shotNumber, name: 'clip' });
  const replacement = await createAsset({ projectId, type: 'character', name: '波', mediaUrls: [src] });
  const second = await createAsset({
    projectId,
    type: 'character',
    name: '晚',
    mediaUrls: ['https://example.invalid/night.png'],
  });
  await createAsset({
    projectId,
    type: 'character',
    name: '环',
    mediaUrls: ['https://example.invalid/original.png'],
  });
  const url = 'http://localhost/api/projects/' + projectId + '/recast';
  const read = () => GET(new Request(url), ctx);
  const save = (body: unknown) =>
    PATCH(new Request(url, { method: 'PATCH', body: JSON.stringify(body) }), ctx);
  const preview = await (await read()).json();
  const change = { revision: preview.revision, asset: replacement.id, name: '环', ids: ['shot1', 'shot3'] };
  const stored = async () => JSON.parse((await getAsset(script.id))!.data).shots;
  const stale = () =>
    db
      .prepare(
        'SELECT type,shot_number FROM project_assets WHERE project_id=? AND stale=1 ORDER BY type,shot_number',
      )
      .all(projectId);
  return { projectId, script, shots, replacement, second, read, preview, change, save, stored, stale };
}
it('previews scene and cost without writes, screenplay, voice or media URLs', async () => {
  const f = await fixture();
  const r = await f.read();
  expect(r.headers.get('cache-control')).toContain('no-store');
  expect(await r.json()).toEqual(f.preview);
  expect(JSON.stringify(f.preview)).not.toMatch(/example\.invalid|speaker-1|别动/);
  expect(f.preview.shots.map((s: { scene: number; cents: number }) => [s.scene, s.cents])).toEqual([
    [1, 120],
    [1, 120],
    [2, 180],
  ]);
  expect(await f.stored()).toEqual(f.shots);
  expect(f.stale()).toEqual([]);
});
it('applies visual changes only to approved shots, keeps dialogue and supports partial reset', async () => {
  const f = await fixture();
  expect((await f.save(f.change)).status).toBe(200);
  expect((await f.save(f.change)).status).toBe(409);
  expect(f.stale()).toEqual(
    ['storyboard', 'video'].flatMap((type) => [1, 3].map((shot_number) => ({ type, shot_number }))),
  );
  const edits = await f.stored();
  expect(edits[1]).toEqual(f.shots[1]);
  expect(edits[0]).toMatchObject(f.shots[0]);
  const known = await loadShotCast(f.projectId, 1);
  expect(subjectsForShot(known.names, known)[0]).toMatchObject({ name: '环', imageUrl: src });
  const undo = {
    ...f.change,
    revision: (await (await f.read()).json()).revision,
    ids: ['shot1'],
    asset: null,
  };
  expect((await f.save(undo)).status).toBe(200);
  expect((await f.stored())[0]).toEqual(f.shots[0]);
  const pick = await loadStoryLooks(f.projectId);
  expect(pick(1, ['环'], 'shot3')?.get('环')?.imageUrl).toBe(src);
  expect(pick(3, ['环'], 'shot1')).toBeUndefined();
});
it('rejects stale asset revisions and stops using a reference when its media changes', async () => {
  const f = await fixture();
  expect((await f.save(f.change)).status).toBe(200);
  const revision = (await (await f.read()).json()).revision;
  await updateAsset(f.replacement.id, { mediaUrls: ['https://example.invalid/new.png'] });
  expect((await f.save({ ...f.change, revision })).status).toBe(409);
  expect((await loadStoryLooks(f.projectId))(1, ['环'], 'shot1')).toBeUndefined();
  expect((await (await f.read()).json()).shots[0].assigned[0].label).toContain('已变化');
});
it('rejects invalid ranges, conflicting actors and cross-project references atomically', async () => {
  const f = await fixture(),
    other = await fixture();
  for (const patch of [
    { ids: [] },
    { ids: ['shot1', 'shot1'] },
    { ids: ['shot1', 'gone'] },
    { name: '晚' },
    { asset: null },
    { asset: other.replacement.id },
    { asset: f.second.id, ids: ['shot1', 'shot2'] },
  ]) {
    expect((await f.save({ ...f.change, ...patch })).status).toBe(400);
  }
  expect(await f.stored()).toEqual(f.shots);
  expect(f.stale()).toEqual([]);
});
it('requires membership to preview and edit', async () => {
  const f = await fixture();
  actor.sub = 'unrelated';
  try {
    expect([403, 404]).toContain((await f.read()).status);
    expect([403, 404]).toContain((await f.save(f.change)).status);
  } finally {
    actor.sub = 'recast-owner';
  }
  expect(await f.stored()).toEqual(f.shots);
});

it('rejects an alias of the same picture already used by the other person in frame', async () => {
  const f = await fixture();
  const copy = await createAsset({
    projectId: f.projectId,
    type: 'character',
    name: '另一个名字',
    mediaUrls: ['https://example.invalid/night.png'],
  });
  const preview = await (await f.read()).json();
  expect(
    (await f.save({ ...f.change, revision: preview.revision, asset: copy.id, ids: ['shot1', 'shot2'] }))
      .status,
  ).toBe(400);
  expect(await f.stored()).toEqual(f.shots);
  expect(f.stale()).toEqual([]);
});

it('detects a shared photo in another binding even when the asset id differs', async () => {
  const f = await fixture();
  const copy = await createAsset({
    projectId: f.projectId,
    type: 'character',
    name: '替身',
    mediaUrls: [src],
  });
  const saveOne = async (name: string, asset: string) =>
    f.save({ ...f.change, revision: (await (await f.read()).json()).revision, name, asset, ids: ['shot2'] });
  expect((await saveOne('晚', f.replacement.id)).status).toBe(200);
  expect((await saveOne('环', copy.id)).status).toBe(400);
  const roles = (await f.stored())[1].roleOverrides;
  expect(roles).toHaveLength(1);
  expect(roles[0].name).toBe('晚');
});
