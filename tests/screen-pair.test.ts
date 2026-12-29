import { expect, it, vi } from 'vitest';
import { nanoid } from 'nanoid';
import { NextRequest } from 'next/server';
import { db, now } from '@/lib/db';
import { createAsset, listAssetsByType } from '@/lib/repos/asset-repo';
import { GET, POST } from '@/app/api/projects/[id]/timeline/route';
import { pairFor, screenDirection, visualCast } from '@/lib/screen-pair';
import { loadShotCast, subjectsForShot, storyboardCrefs } from '@/lib/character-refs';
import { shotPeopleFor4k } from '@/lib/regen-4k-engine';
import { withStageDirective } from '@/lib/stage-scene-store';
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => ({ sub: 'pair-owner' }) }));

const characters = ['环', '晚'];
const pair = { left: '晚', right: '环' };
const bound = { characters, screenPair: pair };
it.each([[], ['环'], ['环', '环'], ['环', '晚', '雨'], ['环', '雨'], ['环', '晚 '], [null, '晚']])(
  'discards ambiguous or stale bindings %#',
  (...characters) => {
    expect(pairFor({ characters, screenPair: pair })).toBeUndefined();
  },
);
it('replaces its previous direction, including after unbinding, leaving ordinary prompt text unchanged', () => {
  expect(visualCast(bound)).toEqual(['晚', '环']);
  expect(characters).toEqual(['环', '晚']);
  const once = screenDirection('两人沿河行走', bound);
  expect(screenDirection(once, bound)).toBe(once);
  expect(screenDirection(once, { characters, screenPair: { left: '环', right: '晚' } })).toBe(
    '[Screen pair: left=环, right=晚] 两人沿河行走',
  );
  expect(screenDirection(once, {})).toBe('两人沿河行走');
});
it('keeps costume and speaker ownership through swaps, reorders, stale writes and reset', async () => {
  const projectId = nanoid(),
    ctx = { params: Promise.resolve({ id: projectId }) };
  const first = 'https://example.invalid/dress-a.png',
    second = 'https://example.invalid/dress-b.png';
  db.prepare(
    "INSERT OR IGNORE INTO users(id,email,password_hash,name,role,created_at) VALUES('pair-owner','pair@example.invalid','','Test','member',?)",
  ).run(now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,'pair-owner','Test','active',?,?)",
  ).run(projectId, now(), now());
  const original = {
    shotNumber: 1,
    characters,
    dialogue: '环：雨停了。',
    speaker: '环',
    voiceId: 'voice-a',
    duration: 4,
  };
  await createAsset({
    projectId,
    type: 'script',
    name: '剧本',
    data: { shots: [original, { shotNumber: 2, characters: ['环'], duration: 3 }] },
  });
  for (const [i, image] of [first, second].entries())
    await createAsset({ projectId, type: 'character', name: characters[i], mediaUrls: [image] });
  const url = 'http://localhost/api/projects/' + projectId + '/timeline';
  const read = async () => (await GET(new NextRequest(url), ctx)).json();
  const write = (body: unknown) =>
    POST(new NextRequest(url, { method: 'POST', body: JSON.stringify(body) }), ctx);
  const { revision, shots } = await read();
  const shotId = shots[0].shotId;
  const blocking = { shotId, pair };
  expect((await write({ blocking })).status).toBe(400);
  expect((await write({ revision, blocking: { shotId: 'foreign', pair } })).status).toBe(409);
  for (const invalid of [{ left: '晚', right: '晚' }, { left: '雨', right: '环' }, false, {}, undefined]) {
    expect((await write({ revision, blocking: { shotId, pair: invalid } })).status).toBe(400);
  }
  expect((await write({ revision, blocking })).status).toBe(200);
  expect((await write({ revision, blocking })).status).toBe(409);
  const next = await read();
  expect(next.shots[0]).toMatchObject({ characters, screenPair: pair });
  expect((await write({ revision: next.revision, shotOrder: [2, 1] })).status).toBe(200);
  const script = JSON.parse((await listAssetsByType(projectId, 'script'))[0].data);
  expect(script.shots[1]).toMatchObject({ ...original, shotId, shotNumber: 2, screenPair: pair });
  const known = await loadShotCast(projectId, 2);
  expect(known.names).toEqual(['晚', '环']);
  expect(storyboardCrefs(known.names, known)).toMatchObject({ cref: second, extras: [first] });
  expect(
    subjectsForShot(known.names, {
      ...known,
      looks: new Map([['环', { imageUrl: 'rain-coat', note: '雨衣' }]]),
    }),
  ).toMatchObject([
    { name: '晚', imageUrl: second },
    { name: '环', imageUrl: 'rain-coat' },
  ]);
  expect((await shotPeopleFor4k(projectId, 2)).people.map((p) => p.name)).toEqual(['晚', '环']);
  const prompt = await withStageDirective(projectId, 2, 'river');
  expect(prompt).toContain('left=晚, right=环');
  expect((await write({ revision: (await read()).revision, blocking: { shotId, pair: null } })).status).toBe(
    200,
  );
  expect((await loadShotCast(projectId, 2)).names).toEqual(characters);
  expect(await withStageDirective(projectId, 2, prompt)).toBe('river');
});
