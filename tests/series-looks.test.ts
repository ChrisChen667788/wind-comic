import { expect, it } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { GET, PATCH } from '@/app/api/series/[id]/looks/route';
import { signToken } from '@/app/api/auth/lib';
import { createAsset } from '@/lib/repos/asset-repo';
import { deleteProjectCascade } from '@/lib/repos/project-repo';
import { validDay, lookOn, storyDay } from '@/lib/series-looks';
import { loadStoryLooks } from '@/lib/repos/series-look-repo';
import { castFromProject, storyboardCrefs, loadShotCast, subjectReferencesFor } from '@/lib/character-refs';
import { identityOf } from '@/lib/repos/timeline-identity';

it.each([-1, 0, 1.1, 100000, '3', null, Infinity])('rejects invalid story day %#', (d) =>
  expect(validDay(d)).toBe(false),
);
it('does not interpolate future looks or use episode numbers as dates', () => {
  const looks = [
    { day: 3, character: '秋', asset: 'third', note: '外套' },
    { day: 1, character: '秋', asset: 'first', note: '白衣' },
  ];
  expect(lookOn(looks, '秋', 2)?.asset).toBe('first');
  expect(lookOn(looks, '秋', 3)?.asset).toBe('third');
  expect(lookOn(looks, '秋')).toBeUndefined();
  expect(lookOn(looks, '秋雨', 4)).toBeUndefined();
  expect(storyDay([{ day: 6, project: 'A', shot: '' }], 'B', '')).toBeUndefined();
});

async function setup() {
  const owner = nanoid(),
    other = nanoid(),
    series = nanoid();
  const create = (uid: string, number: number) => {
    const id = nanoid();
    db.prepare(
      "INSERT INTO projects(id,user_id,title,status,created_at,updated_at,series_id,episode_number) VALUES(?,?,'Test','draft',?,?,?,?)",
    ).run(id, uid, now(), now(), series, number);
    return id;
  };
  for (const user of [owner, other])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','editor','member',?)",
    ).run(user, user + '@example.invalid', now());
  const a = create(owner, 1),
    b = create(owner, 2),
    foreign = create(other, 1);
  const make = (projectId: string, version: number) =>
    createAsset({
      projectId,
      type: 'character',
      name: '秋',
      version,
      mediaUrls: ['https://example.invalid/look' + version + '.png'],
    });
  const first = await make(a, 1),
    last = await make(b, 2),
    stranger = await make(foreign, 3);
  const shots = [
    { shotNumber: 1, characters: ['秋'], shotId: 'present' },
    { shotNumber: 2, characters: ['秋'] },
  ];
  const script = await createAsset({ projectId: b, type: 'script', name: '剧本', data: { shots } });
  const call = (user: string, body?: Record<string, unknown>, project = b) =>
    (body ? PATCH : GET)(
      new Request('http://localhost/?project=' + project, {
        method: body ? 'PATCH' : 'GET',
        body: body ? JSON.stringify({ project, ...body }) : undefined,
        headers: user ? { authorization: 'Bearer ' + signToken({ id: user, role: 'user' }) } : {},
      }),
      { params: Promise.resolve({ id: series }) },
    );
  const write = (revision: number, action: string, extra: object) =>
    call(owner, { revision, action, ...extra });
  const look = (revision: number, day: number, asset: string) =>
    write(revision, 'look', { day, asset, character: '秋', note: day === 1 ? '白衬衣' : '受伤' });
  return { owner, other, a, b, foreign, first, last, stranger, script, shots, call, write, look, series };
}
it('only accepts owned sources and current shots. The response never includes raw source URLs', async () => {
  const { owner, other, first, foreign, stranger, look, call, write } = await setup();
  expect((await call('')).status).toBe(401);
  expect((await call(other)).status).toBe(404);
  expect((await call(owner, undefined, foreign)).status).toBe(404);
  const r = await call(owner);
  expect(r.headers.get('cache-control')).toContain('no-store');
  const raw = await r.text();
  expect(raw).not.toContain('example.invalid');
  expect(raw).not.toContain(stranger.id);
  expect((await look(0, 1, stranger.id)).status).toBe(400);
  expect((await write(0, 'time', { shot: 'deleted', day: 4 })).status).toBe(400);
  expect(
    (await write(0, 'look', { day: 1, asset: first.id, character: '另一人', note: '白衣' })).status,
  ).toBe(400);
  expect((await look(0, 1, first.id)).status).toBe(200);
  expect((await look(0, 1, first.id)).status).toBe(409);
  expect((await (await call(other, undefined, foreign)).json()).looks).toEqual([]);
});
it('applies an older look in a flashback and follows that shot through a timeline reorder', async () => {
  const { owner, b, first, last, script, shots, call, write, look } = await setup();
  const flash = (await (await call(owner)).json()).shots[1].id;
  expect(flash).toBe(identityOf(script, shots[1] as any));
  expect((await look(0, 1, first.id)).status).toBe(200);
  expect((await look(1, 4, last.id)).status).toBe(200);
  expect((await write(2, 'time', { day: 7, shot: '' })).status).toBe(200);
  expect((await write(3, 'time', { day: 2, shot: flash })).status).toBe(200);
  const pick = await loadStoryLooks(b);
  expect(pick(1, ['秋'])?.get('秋')?.note).toBe('受伤');
  expect(pick(2, ['秋'])?.get('秋')?.note).toBe('白衬衣');
  expect(pick(2, ['路人'])).toBeUndefined();
  const locked = {
    primaryRef: 'original',
    lockedCharacters: [
      {
        name: '秋',
        role: 'lead',
        cw: 100,
        imageUrl: 'original',
        refs: [{ role: 'side', url: 'wrong-side' }],
      },
    ],
  };
  const { names, ...known } = await loadShotCast(b, 2);
  const cast = castFromProject(locked, known);
  expect(storyboardCrefs(names, cast).cref).toBe('https://example.invalid/look1.png');
  expect(subjectReferencesFor(names, cast)).toEqual([
    { type: 'character', name: '秋', imageUrl: 'https://example.invalid/look1.png' },
  ]);
  expect(locked.lockedCharacters[0].imageUrl).toBe('original');
  db.prepare('UPDATE project_assets SET data=? WHERE id=?').run(
    JSON.stringify({
      shots: [
        { ...shots[1], shotNumber: 1, shotId: flash },
        { ...shots[0], shotNumber: 2 },
      ],
    }),
    script.id,
  );
  expect((await loadStoryLooks(b))(1, ['秋'])?.get('秋')?.note).toBe('白衬衣');
  expect((await write(4, 'unset', { shot: flash })).status).toBe(200);
  expect((await loadStoryLooks(b))(1, ['秋'])?.get('秋')?.note).toBe('受伤');
  expect((await write(5, 'remove', { day: 4, character: '秋' })).status).toBe(200);
  expect((await loadStoryLooks(b))(1, ['秋'])?.get('秋')?.note).toBe('白衬衣');
});
it('does not use a removed asset or a previous owner and cleans up the last episode', async () => {
  const { owner, a, b, first, series, write, look } = await setup();
  await look(0, 1, first.id);
  await write(1, 'time', { day: 2, shot: '' });
  expect((await loadStoryLooks(b))(1, ['秋'])?.size).toBe(1);
  await deleteProjectCascade(a, owner);
  expect((await loadStoryLooks(b))(1, ['秋'])).toBeUndefined();
  await deleteProjectCascade(b, owner);
  expect(
    db.prepare('SELECT * FROM series_looks WHERE series_id=? AND user_id=?').all(series, owner),
  ).toHaveLength(0);
});

it('pins the exact scene cast and version, follows reorders and reveals inherited outfits on undo', async () => {
  const { owner, other, first, last, stranger, b, script, call, write, look } = await setup();
  const shots = ['present', 'new', 'past'].map((shotId, i) => ({
    shotId,
    shotNumber: i + 1,
    characters: ['秋'],
    scriptSource: { scene: i === 2 ? 2 : 1 },
  }));
  const persist = (next: typeof shots) =>
    db.prepare('UPDATE project_assets SET data=? WHERE id=?').run(JSON.stringify({ shots: next }), script.id);
  persist(shots);
  const view = async () => (await call(owner)).json();
  expect((await view()).shots.map((s: { scene: number }) => s.scene)).toEqual([1, 1, 2]);
  const payload = {
    character: '秋',
    asset: last.id,
    version: 2,
    note: '披风',
    shots: ['present', 'new'],
    start: 'present',
    end: 'present',
  };
  for (const forged of [
    { asset: stranger.id, version: 3 },
    { version: 1 },
    { character: '晓' },
    { shots: ['present'] },
    { shots: ['present', 'new', 'past'] },
    { start: 'past' },
    { end: 'deleted' },
  ]) {
    expect((await write(0, 'wear', { ...payload, ...forged })).status).toBe(400);
  }
  expect((await call(other, { revision: 0, action: 'wear', ...payload })).status).toBe(404);
  expect((await write(0, 'wear', payload)).status).toBe(200);
  const urls = async () => {
    const pick = await loadStoryLooks(b);
    return [1, 2, 3].map((n) => pick(n, ['秋'])?.get('秋')?.imageUrl);
  };
  const rain = 'https://example.invalid/look2.png',
    shirt = 'https://example.invalid/look1.png';
  expect(await urls()).toEqual([rain, rain, undefined]);
  expect((await write(0, 'wear', payload)).status).toBe(409);
  expect((await write(1, 'wear', payload)).status).toBe(400);
  expect((await look(1, 1, first.id)).status).toBe(200);
  expect((await write(2, 'time', { shot: '', day: 1 })).status).toBe(200);
  expect(await urls()).toEqual([rain, rain, shirt]);
  persist([...shots].reverse().map((s, i) => ({ ...s, shotNumber: i + 1 })));
  expect(await urls()).toEqual([shirt, rain, rain]);
  expect((await write(3, 'unwear', { character: '秋', first: 'new' })).status).toBe(400);
  expect((await write(3, 'unwear', { character: '秋', first: 'present' })).status).toBe(200);
  expect((await view()).outfits).toEqual([]);
  expect(await urls()).toEqual([shirt, shirt, shirt]);
  expect((await write(4, 'wear', payload)).status).toBe(400);
  expect(
    (await write(4, 'wear', { ...payload, start: 'new', end: 'new', shots: ['new', 'present'] })).status,
  ).toBe(200);
  db.prepare('UPDATE project_assets SET version=version+1 WHERE id=?').run(last.id);
  expect(await urls()).toEqual([shirt, shirt, shirt]);
});
