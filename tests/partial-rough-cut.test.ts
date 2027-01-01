import { it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { arrivingVideos, draftSequence } from '@/lib/partial-rough-cut';
import { signToken } from '@/app/api/auth/lib';
import { GET } from '@/app/api/projects/[id]/rough-cut/route';
import { createAsset } from '@/lib/repos/asset-repo';

const order = [8, 3, 12, 1, 2, 10, 11, 7];
const shots = order.map((shotNumber) => ({ shotNumber, shotId: 'key-' + shotNumber, duration: 3 }));
const src = '/api/serve-file?key=' + '1'.repeat(32);
const video = (n: number) => ({
  id: 'v' + n,
  shot_number: n,
  version: 1,
  created_at: '2026-12-01',
  updated_at: '2026-12-01',
  media_urls: JSON.stringify([src]),
  persistent_url: null,
  data: '{}',
});
it('keeps the script order and all three gaps for five clips arriving out of order', () => {
  const out = draftSequence(shots, [1, 11, 8, 10, 3, 123].map(video));
  expect(out.map((x) => x.number)).toEqual(order);
  expect(out.filter((x) => x.url)).toHaveLength(5);
  expect(out.filter((x) => !x.url).map((x) => x.number)).toEqual([12, 2, 7]);
  expect(out[2]).toMatchObject({ reason: '缺镜', seconds: 3 });
});
it('does not restore an older cut over newer placeholders, stale footage, errors or changed identities', () => {
  const clips = [
    video(8),
    { ...video(8), id: 'new', created_at: '2026-12-02', data: '{"isAnimatic":true}' },
    { ...video(3), stale: 1 },
    { ...video(12), data: '{"shotId":"replaced"}' },
    { ...video(1), data: '{"status":"error"}' },
    { ...video(2), media_urls: '["https://example.invalid/poster.png"]' },
    { ...video(10), media_urls: '["javascript:alert(1)"]' },
  ];
  const out = draftSequence(shots, clips);
  expect(out.every((x) => !x.url)).toBe(true);
  expect(out.slice(0, 4).map((x) => x.reason)).toEqual(['示意片', '版本已变化', '版本已变化', '尚未完成']);
  expect(draftSequence([shots[0], shots[0]], [video(8)]).every((x) => x.reason === '镜号待核对')).toBe(true);
});
it('writes early, retries an interrupted save and does not duplicate successful batch results', async () => {
  const persisted: number[] = [];
  const write = vi.fn(async (clip: { videoUrl: string; shotNumber?: number }) => {
    persisted.push(clip.shotNumber!);
    return true;
  });
  write.mockRejectedValueOnce(Error('busy'));
  const queue = arrivingVideos(write);
  const clips = [5, 3, 8].map((shotNumber) => ({ shotNumber, videoUrl: src }));
  clips.forEach(queue.add);
  await queue.flush();
  expect(persisted).toEqual([3, 8]);
  clips.forEach(queue.add);
  await queue.flush();
  expect(persisted).toEqual([3, 8, 5]);
  expect(write).toHaveBeenCalledTimes(4);
});
it('serializes successive outputs for each shot without holding up other shots', async () => {
  const events: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const queue = arrivingVideos(async (v) => {
    if (v.videoUrl === 'slow') await gate;
    events.push(v.videoUrl);
    return true;
  });
  queue.add({ shotNumber: 2, videoUrl: 'slow' });
  queue.add({ shotNumber: 2, videoUrl: 'latest' });
  queue.add({ shotNumber: 3, videoUrl: 'other' });
  queue.add({ shotNumber: 4, videoUrl: 'data:video/mp4,' });
  await Promise.resolve();
  expect(events).toEqual(['other']);
  release();
  await queue.flush();
  expect(events).toEqual(['other', 'slow', 'latest']);
});
it('reopens a read-only sequence for project viewers and honors revocation on the next request', async () => {
  const id = randomUUID(),
    owner = randomUUID(),
    viewer = randomUUID();
  for (const user of [owner, viewer])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','viewer','member',?)",
    ).run(user, user + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'sequence','active',?,?)",
  ).run(id, owner, now(), now());
  const ctx = { params: Promise.resolve({ id }) },
    url = 'http://localhost/api/projects/' + id + '/rough-cut';
  const token = signToken(
    db.prepare('SELECT * FROM users WHERE id=?').get(viewer) as Parameters<typeof signToken>[0],
  );
  const read = () => GET(new Request(url, { headers: { authorization: 'Bearer ' + token } }), ctx);
  expect((await GET(new Request(url), ctx)).status).toBe(401);
  expect((await read()).ok).toBe(false);
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'viewer',?)",
  ).run(randomUUID(), id, viewer, now());
  await createAsset({ projectId: id, type: 'script', name: '剧本', data: { shots, title: 'private-title' } });
  await createAsset({ projectId: id, type: 'script', name: 'script-en', data: { shots: [shots[5]] } });
  for (const n of [1, 11, 8, 10, 3])
    await createAsset({
      projectId: id,
      type: 'video',
      shotNumber: n,
      name: 'clip',
      mediaUrls: [src],
      data: { note: 'private-notes' },
    });
  const first = await read();
  expect(first.headers.get('cache-control')).toContain('no-store');
  const { slots } = await first.json();
  expect(slots.map((s: { number: number }) => s.number)).toEqual(order);
  expect(JSON.stringify(slots)).not.toContain('private-');
  expect((await (await read()).json()).slots).toEqual(slots);
  db.prepare('DELETE FROM project_collaborators WHERE project_id=?').run(id);
  expect((await read()).ok).toBe(false);
});

it('persists a completed shot before the producer returns and leaves checkpoint metadata intact', async () => {
  vi.stubEnv('MOCK_ENGINES', '1');
  try {
    const { pipelineUserId } = await import('./helpers/pipeline-user');
    const checkpoints = await import('@/lib/pipeline-checkpoints');
    const { HybridOrchestrator } = await import('@/services/hybrid-orchestrator');
    const { runCreatePipeline } = await import('@/lib/create-pipeline');
    const { SubmissionPending } = await import('@/lib/video-submission');
    const projectId = randomUUID();
    const cp = checkpoints.emptyCheckpoints();
    cp.script = { title: '静音草稿', shots: shots.slice(0, 2) };
    cp.plan = { characters: [{ name: '小团' }], scenes: [] };
    cp.characters = [{ name: '小团' }];
    cp.scenes = [{ name: '门口' }];
    cp.styleBibleUrl = '/api/serve-file?key=preview.png';
    cp.storyboardPlans = cp.storyboards = cp.script.shots.map((s: { shotNumber: number }) => ({
      ...s,
      prompt: '开门',
      imageUrl: cp.styleBibleUrl,
    }));
    cp.videos = [{ shotNumber: 8, videoUrl: src }];
    vi.spyOn(checkpoints, 'loadCheckpoints').mockResolvedValue(cp);
    const read = (n: number) =>
      db
        .prepare("SELECT data FROM project_assets WHERE project_id=? AND type='video' AND shot_number=?")
        .get(projectId, n) as { data: string } | undefined;
    let beforeReturn = false;
    const producer = vi
      .spyOn(HybridOrchestrator.prototype, 'runVideoProducer')
      .mockImplementation(async function (this: InstanceType<typeof HybridOrchestrator>) {
        await createAsset({
          projectId,
          type: 'video',
          name: '视频 8',
          shotNumber: 8,
          mediaUrls: [src],
          data: { original: true },
        });
        const clip = { shotNumber: 3, videoUrl: src, status: 'completed' as const };
        this.onProgress?.('videoClip', clip);
        await vi.waitFor(() => expect(read(3)).toBeDefined(), { timeout: 3000 });
        beforeReturn = true;
        throw new SubmissionPending([clip]);
      });
    const events = vi.fn();
    await runCreatePipeline({ actorId: await pipelineUserId(), projectId, idea: '一段静音草稿' }, events, {
      resume: true,
    });
    expect(producer).toHaveBeenCalledTimes(1);
    expect(beforeReturn).toBe(true);
    expect(JSON.parse(read(3)!.data).shotId).toBe('key-3');
    expect(JSON.parse(read(8)!.data)).toEqual({ original: true });
    expect(events.mock.calls.some(([name]) => name === 'complete')).toBe(false);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
});
