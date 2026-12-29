import { beforeEach, expect, it, vi } from 'vitest';
import { nanoid } from 'nanoid';
import { NextRequest } from 'next/server';
import { db, now } from '@/lib/db';
import { createAsset, listAssetsByType } from '@/lib/repos/asset-repo';
import { GET, POST } from '@/app/api/projects/[id]/timeline/route';
import { loadShotCast, subjectReferencesFor, storyboardCrefs } from '@/lib/character-refs';
import { visualCast, priorityFor, swapReference } from '@/lib/screen-pair';
import { previewCast } from '@/lib/cast-preview';
import { shotPeopleFor4k } from '@/lib/regen-4k-engine';
import { buildSeedanceArkRequest } from '@/services/seedance-ark.service';
import { MinimaxService } from '@/services/minimax.service';
import { fetchWithTimeout } from '@/lib/fetch-timeout';
vi.mock('@/lib/fetch-timeout', async (original) => ({
  ...(await original<typeof import('@/lib/fetch-timeout')>()),
  fetchWithTimeout: vi.fn(),
}));
vi.mock('@/lib/engine-access', () => ({ requireLiveEngine: () => {} }));
const user = vi.hoisted(() => ({ sub: 'cast-owner' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => user }));

const characters = ['秋', '冬', '夏', '春'];
const order = ['春', '冬', '夏', '秋'];
const urls = characters.map((_, i) => 'https://example.invalid/' + i + '.png');
beforeEach(() => {
  user.sub = 'cast-owner';
  vi.stubEnv('MINIMAX_S2V_MAX_SUBJECTS', '2');
  return () => {
    vi.unstubAllEnvs();
  };
});
it.each([
  [[]],
  [characters.slice(1)],
  [['秋', '冬', '夏', '雨']],
  [['秋', '冬', '夏', '夏']],
  [['冬', '秋']],
  [null],
])('rejects non-permutations %#', (referenceOrder) => {
  expect(priorityFor({ characters, referenceOrder })).toBeUndefined();
  expect(visualCast({ characters, referenceOrder })).toEqual(characters);
});
it('respects readable images, deduplication, and per-route capacity', async () => {
  const a = await previewCast(
    characters,
    {
      designed: new Map([
        ['春', urls[0]],
        ['秋', urls[0]],
        ['冬', '/api/serve-file?key=missing-file'],
        ['夏', urls[2]],
      ]),
    },
    {},
  );
  expect(a.board.sent).toEqual(['秋', '夏']);
  expect(a.board.omitted).toEqual([
    { name: '冬', reason: 'unreadable' },
    { name: '春', reason: 'missing' },
  ]);
  expect(a.minimax.sent).toEqual(['秋']);
  expect(a.frame.sent).toEqual([]);
  expect(a.frame.omitted.every((x) => x.reason === 'frame')).toBe(true);
});
it('swaps just the chosen slot even when a missing role precedes it', async () => {
  const cast = { designed: new Map(characters.slice(1).map((n, i) => [n, urls[i]])) };
  const before = await previewCast(characters, cast);
  expect(before.minimax.sent).toEqual(['冬', '夏']);
  const swapped = swapReference(characters, '夏', '春');
  expect(swapped).toEqual(['秋', '冬', '春', '夏']);
  expect((await previewCast(swapped!, cast)).minimax.sent).toEqual(['冬', '春']);
  expect(swapReference(characters, '陌生人', '春')).toBeUndefined();
  expect(swapReference(characters, '春', '春')).toBeUndefined();
  expect(swapReference(characters, '春', '陌生人')).toBeUndefined();
});
it('makes an unreadable candidate replaceable without displacing a readable actor', async () => {
  const cast = {
    designed: new Map(characters.map((n, i) => [n, i === 1 ? '/api/serve-file?key=missing-file' : urls[i]])),
  };
  const before = await previewCast(characters, cast);
  expect(before.board.sent).toEqual(['秋', '夏']);
  expect(before.minimax.sent).toEqual(['秋', '夏']);
  expect(before.board.omitted).toEqual([
    { name: '冬', reason: 'unreadable' },
    { name: '春', reason: 'limit' },
  ]);
  const fixed = await previewCast(swapReference(characters, '冬', '春')!, cast);
  expect(fixed.seedance4k.sent).toEqual(['秋', '春', '夏']);
  expect(fixed.minimax.sent).toEqual(['秋', '春']);
});
it('does not let an unidentified lead displace a named group member when one name is unknown', async () => {
  const cast = {
    primaryLocked: true,
    primaryRef: urls[3],
    protagonistName: '主角',
    designed: new Map([
      ['主角', urls[3]],
      ['江月', urls[1]],
      ['长风', urls[2]],
    ]),
  };
  const names = ['江月', '路人', '长风'];
  expect((await previewCast(names, cast, {})).minimax.sent).toEqual(['江月']);
  expect(subjectReferencesFor(names, cast).map((s) => s.name)).toEqual(['江月', '长风']);
  expect(storyboardCrefs(names, cast)).toMatchObject({ cref: urls[1], extras: [urls[2]] });
  expect(subjectReferencesFor(['甲', '乙', '丙'], cast).map((s) => s.imageUrl)).toEqual([urls[3]]);
});
it('previews four actors and two slots using the same order as the outgoing S2V request, board and 4K', async () => {
  const projectId = nanoid(),
    ctx = { params: Promise.resolve({ id: projectId }) };
  const url = 'http://localhost/api/projects/' + projectId + '/timeline';
  const read = () => GET(new NextRequest(url + '?castPreview=1'), ctx);
  const write = (revision: string, order: unknown) =>
    POST(
      new NextRequest(url, {
        method: 'POST',
        body: JSON.stringify({ revision, priority: { shotId: 's1', order } }),
      }),
      ctx,
    );
  for (const id of ['cast-owner', 'other'])
    db.prepare(
      "INSERT OR IGNORE INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','Test','member',?)",
    ).run(id, id + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,'cast-owner','Test','active',?,?)",
  ).run(projectId, now(), now());
  await createAsset({
    projectId,
    type: 'script',
    name: '剧本',
    data: {
      shots: [
        { shotNumber: 1, shotId: 's1', characters, voiceId: 'speaker-autumn', dialogue: 'private line' },
        { shotNumber: 2, characters: ['other cast'] },
      ],
    },
  });
  for (const [i, image] of urls.entries())
    await createAsset({ projectId, type: 'character', name: characters[i], mediaUrls: [image] });
  const response = await read();
  expect(response.headers.get('cache-control')).toContain('no-store');
  const raw = await response.text();
  expect(raw).not.toMatch(/https|example.invalid|private line|speaker-autumn|other cast/);
  const { revision, shots } = JSON.parse(raw);
  expect(shots[0].preview.minimax).toEqual({
    limit: 2,
    sent: ['秋', '冬'],
    omitted: [
      { name: '夏', reason: 'limit' },
      { name: '春', reason: 'limit' },
    ],
  });
  user.sub = 'other';
  expect([403, 404]).toContain((await read()).status);
  expect([403, 404]).toContain((await write(revision, order)).status);
  user.sub = 'cast-owner';
  expect((await write(revision, ['春', '冬'])).status).toBe(400);
  const savedResponse = await write(revision, order);
  expect(savedResponse.status).toBe(200);
  expect(Object.keys(await savedResponse.json())).toEqual(['revision']);
  expect((await write(revision, null)).status).toBe(409);
  const updated = await (await read()).json();
  const result = updated.shots[0].preview;
  expect(result.minimax.sent).toEqual(['春', '冬']);
  expect(result.minimax.omitted.map((x: { name: string }) => x.name)).toEqual(['夏', '秋']);
  expect(result.board.sent).toEqual(['春', '冬', '夏']);
  const { people } = await shotPeopleFor4k(projectId, 1);
  expect(result.seedance4k.sent).toEqual(people.map((p) => p.name));
  const { content } = buildSeedanceArkRequest(
    'walk',
    { firstFrame: urls[0], subjects: people, model: 'doubao-seedance-2-5-260628', resolution: '4k' },
    {},
  );
  expect(content).toEqual([
    expect.objectContaining({
      text: expect.stringMatching(/图片 2 是「春」.*图片 3 是「冬」.*图片 4 是「夏」/),
    }),
    ...[urls[0], urls[3], urls[1], urls[2]].map((url) => expect.objectContaining({ image_url: { url } })),
  ]);
  const known = await loadShotCast(projectId, 1);
  expect(storyboardCrefs(known.names, known)).toMatchObject({ cref: urls[3], extras: [urls[1], urls[2]] });
  const refs = subjectReferencesFor(known.names, known);
  const adapter = Object.assign(Object.create(MinimaxService.prototype), {
    videoEndpointAvailable: true,
    baseURL: 'https://example.invalid',
  });
  const send = vi.mocked(fetchWithTimeout);
  send.mockRejectedValueOnce(new Error('test transport stop'));
  await expect(adapter.generateVideoS2V('walk', urls[3], { subjectReferences: refs })).rejects.toThrow(
    'test transport stop',
  );
  expect(send).toHaveBeenCalledTimes(1);
  const payload = JSON.parse(String(send.mock.calls[0][1]?.body));
  expect(payload.subject_reference).toEqual(
    result.minimax.sent.map((n: string) => ({ type: 'character', image: [urls[characters.indexOf(n)]] })),
  );
  const saved = JSON.parse((await listAssetsByType(projectId, 'script'))[0].data).shots[0];
  expect(saved).toMatchObject({ characters, voiceId: 'speaker-autumn', referenceOrder: order });
  expect((await write(updated.revision, null)).status).toBe(200);
  expect((await loadShotCast(projectId, 1)).names).toEqual(characters);
});
