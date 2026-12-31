import { beforeEach, expect, it, vi } from 'vitest';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { createAsset, listAssetsByType } from '@/lib/repos/asset-repo';
import { GET, POST } from '@/app/api/projects/[id]/timeline/route';
import { GET as edl } from '@/app/api/projects/[id]/export-edl/route';
import { NextRequest } from 'next/server';

vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => ({ sub: 'sequence-director' }) }));
let projectId: string;
const params = () => ({ params: Promise.resolve({ id: projectId }) });
const request = (body?: unknown) =>
  new NextRequest(
    'http://localhost/api/projects/' + projectId + '/timeline',
    body ? { method: 'POST', body: JSON.stringify(body) } : {},
  );
const read = async () => (await GET(request(), params())).json();
const write = async (body: unknown) => POST(request(body), params());
const comments = () =>
  db
    .prepare('SELECT target_id FROM comments WHERE project_id=? ORDER BY content')
    .all(projectId)
    .map((r: any) => r.target_id);
beforeEach(async () => {
  projectId = nanoid();
  db.prepare(
    "INSERT OR IGNORE INTO users(id,email,password_hash,name,role,created_at) VALUES('sequence-director','sequence@example.invalid','x','Test','member',?)",
  ).run(now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,'sequence-director','Test','active',?,?)",
  ).run(projectId, now(), now());
  const shots = [1, 2, 3].map((n) => ({
    shotNumber: n,
    dialogue: 'line ' + n,
    duration: n + 2,
    characters: [],
    videoUrl: 'https://example.invalid/movie-' + n + '.mp4',
  }));
  await createAsset({ projectId, type: 'script', name: '剧本', data: { shots } });
  await createAsset({
    projectId,
    type: 'timeline',
    name: 'cut',
    data: {
      timeline: shots,
      voiceoverClips: shots.map((s) => ({ shotNumber: s.shotNumber, audioUrl: s.videoUrl + '.wav' })),
    },
  });
  for (const s of shots) {
    const n = s.shotNumber;
    for (const type of ['storyboard', 'video', 'stage-scene'])
      await createAsset({
        projectId,
        type,
        name: 'take ' + n,
        shotNumber: n,
        mediaUrls: [type === 'video' ? s.videoUrl : 'https://example.invalid/pic-' + n + '.png'],
        data: { shotNumber: n },
      });
    db.prepare(
      'INSERT INTO comments(id,project_id,target_type,target_id,author_user_id,author_name,content,created_at) VALUES(?,?,?,?,?,?,?,?)',
    ).run(
      nanoid(),
      projectId,
      n === 2 ? 'storyboard' : 'shot',
      projectId + ':' + n,
      'sequence-director',
      'Demo',
      'note' + n,
      now(),
    );
  }
});
it('reorders pictures, comments, clip durations and subtitles with their shot', async () => {
  await write({
    trackEdits: [{ trackType: 'subtitle', segmentKey: 'subtitle-shot-2', customText: 'translation' }],
  });
  const original = await read();
  const response = await write({
    shotOrder: [3, 1, 2],
    durations: { '3': 9, '1': 4, '2': 5 },
    revision: original.revision,
  });
  expect(response.status).toBe(200);
  const after = await read();
  expect(after.shots.map((s: any) => [s.dialogue, s.duration, s.videoUrl.split('-').at(-1)])).toEqual([
    ['line 3', 9, '3.mp4'],
    ['line 1', 4, '1.mp4'],
    ['line 2', 5, '2.mp4'],
  ]);
  expect(after.shots[0].shotId).toBe(original.shots[2].shotId);
  expect(comments()).toEqual([2, 3, 1].map((n) => projectId + ':' + n));
  expect(after.tracks.subtitle.find((s: any) => s.id === 'subtitle-shot-3')?.label).toBe('translation');
});
it('inserts two shots, keeps existing targets and exports the right clips', async () => {
  const before = await read();
  expect(
    (
      await write({
        shotOrder: [1, -1, -2, 2, 3],
        insertions: [
          { temp: -1, description: 'A' },
          { temp: -2, description: 'B' },
        ],
        revision: before.revision,
      })
    ).status,
  ).toBe(200);
  const after = await read();
  expect(after.shots.map((s: any) => s.dialogue)).toEqual(['line 1', '', '', 'line 2', 'line 3']);
  expect(new Set(after.shots.map((s: any) => s.shotId)).size).toBe(5);
  expect(after.shots[3]).toMatchObject({
    shotId: before.shots[1].shotId,
    videoUrl: 'https://example.invalid/movie-2.mp4',
    thumbnailUrl: 'https://example.invalid/pic-2.png',
  });
  expect(comments()).toEqual([1, 4, 5].map((n) => projectId + ':' + n));
  const track = JSON.parse((await listAssetsByType(projectId, 'timeline'))[0].data);
  expect(track.timeline.map((s: any) => s.shotNumber)).toEqual([1, 4, 5]);
  expect(track.voiceoverClips[1].shotNumber).toBe(4);
  const out = await edl(
    new NextRequest('http://localhost/api/projects/' + projectId + '/export-edl'),
    params(),
  );
  expect(out.status).toBe(200);
  const text = await out.text();
  expect(text).toContain('movie-2.mp4');
  expect(text.indexOf('movie-2.mp4')).toBeLessThan(text.indexOf('movie-3.mp4'));
});
it('rejects a stale tab and invalid reorderings without overwriting the current edit', async () => {
  const before = await read();
  await write({ shotOrder: [2, 3, 1], revision: before.revision });
  const current = await read();
  expect((await write({ shotOrder: [3, 2, 1], revision: before.revision })).status).toBe(409);
  for (const shotOrder of [
    [1, 1, 2],
    [4, 1],
    [0, 1],
    [-1, 2],
  ])
    expect((await write({ shotOrder })).status).toBe(400);
  expect((await read()).shots).toEqual(current.shots);
});
it('keeps linked reviews, both subtitle edits and identities through a round trip', async () => {
  db.prepare(
    "INSERT INTO shot_vision_audits(id,project_id,shot_number,score,verdict,created_at) VALUES(?,?,1,95,'pass',?)",
  ).run(nanoid(), projectId, now());
  const audit = () =>
    db.prepare('SELECT shot_number FROM shot_vision_audits WHERE project_id=?').get(projectId) as {
      shot_number: number;
    };
  const before = await read();
  expect((await read()).shots).toEqual(before.shots);
  const trackEdits = ['A', 'B'].map((customText, i) => ({
    trackType: 'subtitle',
    segmentKey: 'subtitle-shot-' + (i + 1),
    customText,
  }));
  expect((await write({ revision: before.revision, shotOrder: [2, 1, 3], trackEdits })).status).toBe(200);
  const swapped = await read();
  expect(swapped.tracks.subtitle.slice(0, 2).map((s: any) => s.label)).toEqual(['B', 'A']);
  expect(audit().shot_number).toBe(2);
  expect((await write({ revision: swapped.revision, shotOrder: [2, 1, 3] })).status).toBe(200);
  const restored = await read();
  expect(restored.tracks.subtitle.slice(0, 2).map((s: any) => s.label)).toEqual(['A', 'B']);
  expect(restored.shots).toEqual(before.shots);
  expect(audit().shot_number).toBe(1);
});
it('rolls back the script, media and track edits if a destination already holds unmatched material', async () => {
  await createAsset({ projectId, type: 'video', shotNumber: 4, name: 'unmatched', data: { shotNumber: 4 } });
  const before = await read();
  const response = await write({
    revision: before.revision,
    shotOrder: [-1, 1, 2, 3],
    insertions: [{ temp: -1, description: 'new' }],
    trackEdits: [{ trackType: 'subtitle', segmentKey: 'subtitle-shot-2', customText: 'new' }],
  });
  expect(response.status).toBe(409);
  expect(await read()).toEqual(before);
  expect(comments()).toEqual([1, 2, 3].map((n) => projectId + ':' + n));
});
it('rejects malformed drafts and preserves unrelated ordinal assets', async () => {
  await createAsset({ projectId, type: 'character', name: 'actor', shotNumber: 2, data: { shotNumber: 2 } });
  const { revision } = await read();
  for (const insertions of [
    [{ temp: 1, description: 'x' }],
    [{ temp: -1, description: '  ' }],
    [{ temp: -1, description: 'x'.repeat(501) }],
    [
      { temp: -1, description: 'x' },
      { temp: -1, description: 'y' },
    ],
  ]) {
    expect((await write({ revision, shotOrder: [1, -1, 2, 3], insertions })).status).toBe(400);
  }
  expect((await write({ shotOrder: [1, -1, 2, 3], insertions: [{ temp: -1, description: 'x' }] })).status).toBe(
    400,
  );
  expect((await write({ revision, shotOrder: [2, 1, 3] })).status).toBe(200);
  expect((await listAssetsByType(projectId, 'character'))[0].shot_number).toBe(2);
});
it('moves retakes, alignment scores and previous candidate sets without losing swapped keys', async () => {
  const kinds = [
    'shot-audio',
    'shot-audio-take',
    'shot-video-take',
    'shot-ref-video',
    'candidate_set',
    'storyboard-sketch',
  ];
  for (const type of kinds)
    await createAsset({ projectId, type, name: 'source 2', shotNumber: 2, data: { shotNumber: 2 } });
  await createAsset({ projectId, type: 'lipsync-align', name: 'checks', data: { scores: { 1: 12, 2: 97 } } });
  await createAsset({ projectId, type: 'voiceover', name: 'legacy', data: { clips: [{ shot_number: '2' }] } });
  const { revision } = await read();
  expect((await write({ shotOrder: [2, 1, 3], revision })).status).toBe(200);
  for (const type of kinds) {
    const [row] = await listAssetsByType(projectId, type);
    expect(row.shot_number).toBe(1);
    expect(JSON.parse(row.data).shotNumber).toBe(1);
  }
  expect(JSON.parse((await listAssetsByType(projectId, 'lipsync-align'))[0].data).scores).toEqual({
    1: 97,
    2: 12,
  });
  expect(JSON.parse((await listAssetsByType(projectId, 'voiceover'))[0].data).clips[0].shot_number).toBe('1');
});
it('protects a queued voice retake without blocking duration-only edits', async () => {
  db.prepare(
    "INSERT INTO pipeline_jobs(id,project_id,type,state,created_at,updated_at) VALUES(?,?,'voice-retake','queued',?,?)",
  ).run(nanoid(), projectId, now(), now());
  const before = await read();
  const blocked = await write({ revision: before.revision, shotOrder: [2, 1, 3] });
  expect(blocked.status).toBe(409);
  expect((await blocked.json()).error).toContain('生成任务');
  expect(await read()).toEqual(before);
  expect((await write({ revision: before.revision, shotOrder: [1, 2, 3], durations: { 2: 8 } })).status).toBe(
    200,
  );
});

it('keeps two independent video approvals with their shots through a swap and a single unlock', async () => {
  const {decideBoard,readBoardChecks}=await import('@/lib/repos/board-lock');
  const {listProjectAssets}=await import('@/lib/repos/asset-repo');
  const current=async()=>readBoardChecks(projectId,await listProjectAssets(projectId));
  const original=await current();
  for(const row of original.slice(0,2)){
    const locked=await decideBoard(projectId,{...row,action:'lock'});
    if(!locked)throw new Error('lock failed');
    const ok=await decideBoard(projectId,{...locked,action:'approve',video:row.videos[0].id});
    expect(ok?.videos[0].reviewed).toBe(true);
  }
  expect((await write({shotOrder:[2,1,3],revision:(await read()).revision})).status).toBe(200);
  const [a,b,c]=await current();
  expect([a.board,b.board]).toEqual([original[1].board,original[0].board]);
  expect([a.state,b.state,c.state]).toEqual(['locked','locked','open']);
  expect([a.videos[0].reviewed,b.videos[0].reviewed]).toEqual([true,true]);
  expect((await decideBoard(projectId,{...a,action:'unlock'}))?.state).toBe('unlocked');
  const after=await current();
  expect(after[0].videos[0].reviewed).toBe(false);
  expect(after.slice(1)).toEqual([b,c]);
});
