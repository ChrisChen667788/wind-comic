import { expect, it, vi } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { createAsset, updateAsset } from '@/lib/repos/asset-repo';
import { projectRights, setRights } from '@/lib/repos/asset-rights';
import { deleteProjectCascade } from '@/lib/repos/project-repo';
import { GET } from '@/app/api/projects/[id]/lipsync/route';
import { POST } from '@/app/api/projects/[id]/lipsync/render/route';
import { inspectTarget, shotIdentity } from '@/lib/lip-targets';
import { buildLipSyncPlan, dialogueLinesFromShots } from '@/lib/lipsync-plan';
import type { ScriptShot } from '@/types/agents';

const mock = vi.hoisted(() => ({ sub: '', dispatch: vi.fn(async () => ({ tried: [], result: null })) }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => ({ sub: mock.sub }) }));
vi.mock('@/lib/lipsync-providers', () => ({
  lipSyncEngineConfigured: () => true,
  dispatchLipSyncGenerate: mock.dispatch,
  listLipSyncProviders: () => [],
}));
const shot = {
  shotNumber: 1,
  duration: 1,
  characters: ['晓月'],
  dialogue: '回去吧。',
  shotSize: '特写',
} as ScriptShot;
const audio = { durationSec: 1.18, offsetMs: 100, speaker: '晓月', text: shot.dialogue };
it('measures the close-up on the absolute clock without counting the lead-in twice', () => {
  const row = inspectTarget(shot, 2000, 3000, audio);
  expect(row).toMatchObject({ view: '特写', entryMs: 2100, audioEndMs: 3180, overMs: 180 });
  expect(row.problems.join('')).toContain('180 ms');
  expect(inspectTarget(shot, 0, 1000, { ...audio, durationSec: 1 }).problems).toEqual([]);
});
it('never assigns narration, conflicting labels or a second performer to the first face', () => {
  const crowd = { ...shot, characters: ['晓月', '林川'] };
  expect(shotIdentity(crowd)).toMatchObject({ speaker: '', unknown: true });
  expect(inspectTarget({ ...crowd, speaker: '林川' }, 0, 1000, audio).view).toBe('多人同框');
  expect(
    inspectTarget({ ...shot, speaker: '晓月', dialogue: '林川：再见' }, 0, 1000, audio).problems.length,
  ).toBeGreaterThan(0);
  for (const voice of [
    { speaker: '岸上人' },
    { offScreen: true },
    { dialogue: '旁白：起风了。' },
    { dialogue: '晓月（画外音）：别走。' },
    { dialogue: 'VO: wait.' },
  ]) {
    const s = { ...shot, ...voice };
    expect(inspectTarget(s, 0, 1000, audio).view).toBe('旁白或画外音');
    expect(buildLipSyncPlan(dialogueLinesFromShots([s])).perLine[0].alignment.alignable).toBe(false);
  }
});
it('blocks stale recordings, wide views and manual recordings even after editing', () => {
  const clean = { ...audio, durationSec: 0.9 };
  for (const attr of [
    { localOnly: true },
    { text: '旧版' },
    { speaker: '旁人' },
    { offsetMs: 950 },
    { durationSec: NaN },
  ])
    expect(inspectTarget(shot, 0, 1000, { ...clean, ...attr }).problems.length).toBeGreaterThan(0);
  expect(inspectTarget({ ...shot, shotSize: '远景' }, 0, 1000, clean).problems.join('')).toContain('近景');
});
it('validates owner, registered slots, explicit consent and revision before provider dispatch', async () => {
  const id = nanoid(),
    owner = nanoid(),
    viewer = nanoid();
  for (const uid of [owner, viewer])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','Test','member',?)",
    ).run(uid, uid + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'Test','completed',?,?)",
  ).run(id, owner, now(), now());
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'editor',?)",
  ).run(nanoid(), id, viewer, now());
  const ctx = { params: Promise.resolve({ id }) },
    url = 'http://localhost/api/projects/' + id + '/lipsync';
  const review = async () => (await (await GET(new Request(url), ctx)).json()).targets[0];
  const submit = async (approval: unknown, extras = {}) =>
    (
      await POST(
        new Request(url + '/render', {
          method: 'POST',
          body: JSON.stringify({ shotNumber: 1, approval, ...extras }),
        }),
        ctx,
      )
    ).status;
  try {
    mock.sub = owner;
    await createAsset({ projectId: id, type: 'script', name: '剧本', data: { shots: [shot] } });
    await createAsset({
      projectId: id,
      type: 'storyboard',
      name: '特写',
      shotNumber: 1,
      mediaUrls: ['https://cdn.example/face.jpg'],
      data: {},
    });
    const track = await createAsset({
      projectId: id,
      type: 'shot-audio',
      name: '对白',
      shotNumber: 1,
      mediaUrls: ['https://cdn.example/voice.wav'],
      data: { ...audio, durationSec: 0.8 },
    });
    expect((await review()).problems.join('')).toContain('授权未登记');
    expect(await submit(null)).toBe(422);
    const register = async (expires = '') => {
      for (const row of (await projectRights(id, 'internal')).rows)
        expect(await setRights(id, { ...row, scope: 'internal', source: '原创', expires })).toBe(200);
    };
    await register();
    const a = {
      shot: 1,
      revision: (await review()).revision,
      allowSend: true,
      singleFace: true,
      speaker: '晓月',
    };
    mock.sub = viewer;
    expect(await submit(a)).toBe(403);
    mock.sub = owner;
    for (const attr of [
      { speaker: '林川' },
      { allowSend: false },
      { singleFace: false },
      { revision: 'stale' },
    ])
      expect(await submit({ ...a, ...attr })).toBe(409);
    expect(await submit(a, { audioUrl: 'https://cdn.example/wrong' })).toBe(400);
    await register('2001-01-01');
    expect(await submit(a)).toBe(422);
    await register();
    expect(await submit(a)).toBe(409);
    await updateAsset(track.id, { data: { ...audio, durationSec: 0.8, localRecording: true } });
    expect((await review()).problems.join('')).toContain('仅供本机');
    expect(await submit({ ...a, revision: (await review()).revision })).toBe(422);
    expect(mock.dispatch).not.toHaveBeenCalled();
  } finally {
    await deleteProjectCascade(id);
    for (const uid of [viewer, owner]) db.prepare('DELETE FROM users WHERE id=?').run(uid);
  }
});
