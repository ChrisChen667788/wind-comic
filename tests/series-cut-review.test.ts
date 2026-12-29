import { it, expect, vi, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { createAsset } from '@/lib/repos/asset-repo';
import { GET } from '@/app/api/series/[id]/cut-review/route';
import { cutTiming } from '@/lib/series-cut-review';

afterEach(() => vi.unstubAllGlobals());
function pair() {
  const id = randomUUID(),
    user = randomUUID(),
    ctx = { params: Promise.resolve({ id }) };
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','director','member',?)",
  ).run(user, user + '@example.invalid', now());
  const [a, b] = [2, 10].map((n) => {
    const pid = randomUUID();
    db.prepare(
      "INSERT INTO projects(id,user_id,title,status,created_at,updated_at,series_id,episode_number) VALUES(?,?,?,'completed',?,?,?,?)",
    ).run(pid, user, '第' + n + '集', now(), now(), id, n);
    return pid;
  });
  const load = (from = a, to = b, actor = user) =>
    GET(
      new Request('http://localhost/series?' + new URLSearchParams({ from, to }), {
        headers: actor ? { authorization: 'Bearer ' + signToken({ id: actor, role: 'user' }) } : {},
      }),
      ctx,
    );
  return { a, b, load };
}
it('uses display PTS relative to the first frame for VFR, negative start and two time bases', () => {
  const p = {
    streams: [{ time_base: '1/90000' }],
    frames: [-7200, -3500, 0, 5100].map((best_effort_timestamp) => ({ best_effort_timestamp })),
  };
  expect(cutTiming(p, 'last')).toEqual({ ordinal: 3, pts: 5100, seconds: 12300 / 90000, base: '1/90000' });
  expect(cutTiming({ ...p, streams: [{ time_base: '1001/30000' }] }, 'first')).toEqual({
    ordinal: 0,
    pts: -7200,
    seconds: 0,
    base: '1001/30000',
  });
});
it('never estimates a missing timestamp or extrapolates backwards', () => {
  const stream = { streams: [{ time_base: '1/24' }] },
    frames = [{ best_effort_timestamp: 8 }, { best_effort_timestamp: 4 }];
  expect(cutTiming({ ...stream, frames }, 'last')).toBeNull();
  expect(cutTiming({ ...stream, frames: [{}] }, 'first')).toBeNull();
  expect(cutTiming({ streams: [{ time_base: '1/0' }], frames }, 'first')).toBeNull();
  expect(cutTiming({}, 'last')).toBeNull();
});
it('checks identity, both series memberships, direction and distinct numbers before reading media', async () => {
  const { a, b, load } = pair();
  expect((await load(a, b, '')).status).toBe(401);
  expect((await load(a, b, randomUUID())).status).toBe(404);
  expect((await load(a, pair().b)).status).toBe(404);
  expect((await load(b, a)).status).toBe(400);
  expect((await load(b, b)).status).toBe(400);
});
it('compares last and first non-empty lines of the primary script, without creating a new voice assignment', async () => {
  const { a, b, load } = pair();
  for (const projectId of [a, b]) {
    await createAsset({
      projectId,
      type: 'script',
      name: 'script-ru',
      data: { shots: [{ shotNumber: 1, dialogue: 'translation' }] },
    });
    await createAsset({
      projectId,
      type: 'script',
      name: '剧本',
      data: {
        shots: [
          { shotNumber: 1, dialogue: ' ' },
          { shotNumber: 2, dialogue: '早', character: '小人' },
          { shotNumber: 4, dialogue: '晚安', characters: ['月亮'] },
          { shotNumber: 6 },
        ],
      },
    });
  }
  await createAsset({ projectId: a, type: 'voice-cast', name: '配音', data: { cast: { 月亮: '秋' } } });
  await createAsset({
    projectId: a,
    type: 'voice-overrides',
    name: '声音',
    data: { overrides: { 月亮: '冬' } },
  });
  await createAsset({
    projectId: a,
    type: 'shot-audio',
    name: '配音',
    shotNumber: 4,
    data: { voiceId: '夏' },
  });
  const res = await load();
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toContain('no-store');
  const { from, to } = await res.json();
  expect(from.line).toEqual({ number: 4, dialogue: '晚安', speaker: '月亮', voice: '冬', recorded: '夏' });
  expect(to.line).toEqual({ number: 2, dialogue: '早', speaker: '小人', voice: '', recorded: '' });
  expect(
    db.prepare("SELECT 1 FROM project_assets WHERE project_id=? AND type='voice-cast'").get(b),
  ).toBeUndefined();
});
it('rejects unsigned paths, hides sensitive fields, never follows external media', async () => {
  const { a, b, load } = pair();
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  await createAsset({
    projectId: a,
    type: 'script',
    name: '剧本',
    data: { shots: [{ shotNumber: 2, dialogue: 'https://invalid.example/file', character: '小人' }] },
  });
  await createAsset({
    projectId: a,
    type: 'final_video',
    name: '文件',
    mediaUrls: ['https://invalid.example/clip'],
  });
  await createAsset({
    projectId: b,
    type: 'final_video',
    name: '文件',
    mediaUrls: ['/api/serve-file?path=unsigned'],
  });
  const r = await (await load()).json();
  expect(r.from.picture.state).toBe('external');
  expect(r.to.picture.state).toBe('missing');
  expect(r.from.line.dialogue).toBe('');
  expect(JSON.stringify(r)).not.toMatch(/unsigned|invalid\.example/);
  expect(network).not.toHaveBeenCalled();
});
