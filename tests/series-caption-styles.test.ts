import { expect, it } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { GET, PATCH } from '@/app/api/series/[id]/captions/route';
import { signToken } from '@/app/api/auth/lib';
import { createAsset } from '@/lib/repos/asset-repo';
import { deleteProjectCascade } from '@/lib/repos/project-repo';
import { resolveCaption, type CaptionView } from '@/lib/series-captions';
import { applyTrackEdits } from '@/lib/timeline-tracks';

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
  const shots = [
    { shotId: 'left', shotNumber: 1, duration: 2, dialogue: '初次见面。', characters: ['秋'] },
    {
      shotId: 'middle',
      shotNumber: 2,
      duration: 4,
      dialogue: '再见。',
      speaker: '秋',
      characters: ['秋', '冬'],
    },
    { shotId: 'right', shotNumber: 3, duration: 3, dialogue: '喂？', characters: ['秋', '冬'] },
  ];
  for (const projectId of [a, b])
    await createAsset({ projectId, type: 'script', name: '剧本', data: { shots } });
  const call = (user: string, project: string, body?: object, ass?: string) => {
    const url = 'http://localhost/?project=' + project + (ass ? '&format=ass&revision=' + ass : '');
    return (body ? PATCH : GET)(
      new Request(url, {
        method: body ? 'PATCH' : 'GET',
        headers: user ? { authorization: 'Bearer ' + signToken({ id: user, role: 'user' }) } : {},
        body: body ? JSON.stringify({ project, ...body }) : undefined,
      }),
      { params: Promise.resolve({ id: series }) },
    );
  };
  const get = async (project = a): Promise<CaptionView> => {
    const res = await call(owner, project);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    return res.json();
  };
  const change = async (v: CaptionView, patch: object): Promise<CaptionView> => {
    const res = await call(owner, v.project, { revision: v.revision, ...patch });
    expect(res.status).toBe(200);
    return res.json();
  };
  return { get, change, call, a, b, foreign, owner, other, shots, series };
}
const setActor = { action: 'speaker', speaker: '秋', font: 'serif', color: '#4455bb' };
const setTheme = { action: 'theme', font: 'noto', color: '#abcdef' };
it('preserves the confirmed color with the shot when the series theme changes in a different episode', async () => {
  const { get, change, b } = await setup();
  const v = await change(await get(), setActor);
  const first = await change(v, { action: 'confirm', key: v.lines[0].key, color: '#123456' });
  const second = await change(await get(b), setTheme);
  const back = await get();
  expect(first.colors).toEqual(back.colors);
  expect(resolveCaption(back, back.lines[0])).toMatchObject({
    font: 'serif',
    color: '#123456',
    colorSource: '单句确认',
    fontSource: '角色',
  });
  expect(resolveCaption(back, back.lines[1]).color).toBe('#4455BB');
  expect(resolveCaption(back, back.lines[2])).toMatchObject({
    font: 'noto',
    color: '#ABCDEF',
    colorSource: '全剧',
  });
  expect(resolveCaption(second, second.lines[0]).color).toBe('#4455BB');
  const released = await change(back, { action: 'release', key: back.lines[0].key });
  expect(resolveCaption(released, released.lines[0]).colorSource).toBe('角色');
  const partial = await change(released, { ...setActor, color: null });
  expect(resolveCaption(partial, partial.lines[0])).toMatchObject({
    colorSource: '全剧',
    fontSource: '角色',
  });
  const clear = await change(partial, { ...setActor, color: null, font: null });
  expect(clear.theme.cast).toEqual([]);
});
it('does not apply the old color to changed words. Export rechecks revision and stale confirmations', async () => {
  const { get, change, a, call, owner } = await setup();
  const v = await get();
  const color = { action: 'confirm', key: v.lines[0].key, color: '#45AFB6' };
  const before = await change(v, color);
  await applyTrackEdits(a, [
    { trackType: 'subtitle', segmentKey: 'subtitle-shot-1', customText: '新稿。' },
    { trackType: 'subtitle', segmentKey: 'subtitle-shot-2', muted: true },
  ]);
  const after = await get();
  expect(after.lines).toHaveLength(2);
  expect(resolveCaption(after, after.lines[0]).previousColor).toBe('#45AFB6');
  expect(resolveCaption(after, after.lines[0])).toMatchObject({ stale: true, pinned: false });
  for (const rev of [before.revision, after.revision])
    expect((await call(owner, a, undefined, rev)).status).toBe(409);
  const confirmed = await change(after, color);
  const res = await call(owner, a, undefined, confirmed.revision);
  expect(res.status).toBe(200);
  const text = await res.text();
  expect(text).toContain('新稿。');
  expect(text).not.toContain('再见。');
  expect(text).toContain('&H00B6AF45');
});
it('retains the line identity across renumbering and invalidates speaker changes', async () => {
  const { get, change, a, shots } = await setup();
  const v = await get();
  await change(v, { action: 'confirm', key: v.lines[1].key, color: '#990000' });
  const update = () =>
    db
      .prepare("UPDATE project_assets SET data=? WHERE type='script' AND project_id=?")
      .run(JSON.stringify({ shots }), a);
  shots.reverse();
  shots.forEach((s, i) => (s.shotNumber = i + 4));
  update();
  const back = await get();
  expect(resolveCaption(back, back.lines[1]).pinned).toBe(true);
  shots[1].speaker = '冬';
  update();
  const changed = await get();
  expect(resolveCaption(changed, changed.lines[1]).stale).toBe(true);
});
it('gates other users and rejects unknown rules, stale writes and style injection', async () => {
  const { get, call, owner, other, a, foreign } = await setup();
  const v = await get();
  const send = (patch: object) => call(owner, a, { ...setActor, revision: v.revision, ...patch });
  expect((await call('', a)).status).toBe(401);
  expect((await call(other, a)).status).toBe(404);
  expect((await call(owner, foreign)).status).toBe(404);
  for (const patch of [
    { font: '__proto__' },
    { font: 'helvetica\n' },
    { color: '#00000000' },
    { speaker: '不在场' },
    { action: 'confirm', key: 'unknown' },
    { color: 'red' },
    { action: 'reset' },
  ])
    expect((await send(patch)).status).toBe(400);
  const responses = await Promise.all([send({}), send(setTheme)]);
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await send({})).status).toBe(409);
});
it('exports safe timed ASS with the selected font, no raw formatting, speaker name or asset keys', async () => {
  const { get, change, owner, call, a } = await setup();
  await applyTrackEdits(a, [
    {
      trackType: 'subtitle',
      segmentKey: 'subtitle-shot-1',
      customText: '{\\pos(2,3)}第一句\nDialogue: not an event',
      durationOverrideSec: 2.999,
    },
  ]);
  const v = await change(await get(), setActor);
  const r = await call(owner, a, undefined, v.revision);
  expect(r.headers.get('content-disposition')).toContain('dialogue.ass');
  const body = await r.text();
  expect(body).toContain('Source Han Serif SC');
  expect(body).toContain('0:00:03.00');
  expect(body).toContain('第一句\\NDialogue: not an event');
  expect(body).not.toMatch(/\\pos|秋/);
  expect(body).not.toContain(v.lines[0].key);
  expect(body.match(/^Dialogue:/gm)).toHaveLength(3);
});
it('refuses to overwrite malformed stored profiles and deletes per-episode records before the series theme', async () => {
  const { get, change, call, owner, a, b, series } = await setup();
  const v = await change(await get(), setTheme);
  await change(v, { action: 'confirm', key: v.lines[0].key, color: '#ffee33' });
  const count = () => db.prepare('SELECT * FROM series_caption_styles WHERE series_id=?').all(series).length;
  expect(count()).toBe(2);
  db.prepare("UPDATE series_caption_styles SET data='broken' WHERE project_id=?").run(a);
  expect((await call(owner, a)).status).toBe(422);
  expect(await deleteProjectCascade(a, owner)).toBe(true);
  expect(count()).toBe(1);
  expect((await get(b)).theme.font).toBe('noto');
  expect(await deleteProjectCascade(b, owner)).toBe(true);
  expect(count()).toBe(0);
});
