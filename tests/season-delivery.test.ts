import { it, expect } from 'vitest';
import { unzipSync } from 'fflate';
import { createHash, randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { applyTrackEdits } from '@/lib/timeline-tracks';
import { createAsset } from '@/lib/repos/asset-repo';
import { POST } from '@/app/api/series/[id]/delivery/route';

function season(numbers = [10, 2]) {
  const user = randomUUID(),
    id = randomUUID();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','director','member',?)",
  ).run(user, user + '@example.invalid', now());
  const ids = numbers.map((n) => {
    const project = randomUUID();
    const review = {
      overallScore: 83,
      passed: false,
      summary: '检查节奏',
      items: [
        {
          shotNumber: 2,
          issue: '跨轴',
          suggestion: 'https://example.invalid/path',
          severity: 'major',
          privateNote: 'omit-me',
        },
      ],
    };
    db.prepare(
      "INSERT INTO projects(id,user_id,title,status,created_at,updated_at,series_id,episode_number,director_notes) VALUES(?,?,?,'draft',?,?,?,?,?)",
    ).run(project, user, '未导出标题', now(), now(), id, n, JSON.stringify(review));
    return project;
  });
  const load = (actor = user) =>
    POST(
      new Request('http://localhost/', {
        method: 'POST',
        headers: actor ? { authorization: 'Bearer ' + signToken({ id: actor, role: 'user' }) } : {},
      }),
      { params: Promise.resolve({ id }) },
    );
  return { ids, load, id, user };
}
async function extract(r: Response) {
  expect(r.status).toBe(200);
  const files = unzipSync(new Uint8Array(await r.arrayBuffer()));
  const read = (file: string) => Buffer.from(files[file]).toString('utf8');
  return { files, read, manifest: JSON.parse(read('manifest.json')) };
}
it('exports only the signed-in owner and uses a private attachment', async () => {
  const { load } = season([1]);
  expect((await load('')).status).toBe(401);
  expect((await load(randomUUID())).status).toBe(404);
  const r = await load();
  expect(r.headers.get('content-disposition')).toContain('season.zip');
  expect(r.headers.get('cache-control')).toContain('no-store');
  expect(r.headers.get('content-type')).toBe('application/zip');
});
it('retains numeric positions from the first episode, explains gaps and verifies every file', async () => {
  const { load, ids } = season();
  await createAsset({
    projectId: ids[0],
    type: 'final_video',
    name: '视频',
    mediaUrls: ['https://example.invalid/film'],
  });
  const res = await load();
  expect(res.headers.get('x-season-count')).toBe('9');
  const { read, files, manifest } = await extract(res);
  expect(manifest.episodes.map((e: { number: number }) => e.number)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
  expect(read('E003/missing.txt')).toContain('没有项目');
  expect(read('E002/notes.txt')).toContain('没有成片地址');
  expect(read('E010/notes.txt')).toContain('仅有外链');
  const entries = [manifest.readme, ...manifest.episodes.flatMap((e: { files: unknown[] }) => e.files)];
  expect(entries).toHaveLength(Object.keys(files).length - 1);
  for (const entry of entries) {
    expect(createHash('sha256').update(files[entry.file]).digest('hex')).toEqual(entry.sha256);
    expect(files[entry.file].length).toBe(entry.bytes);
  }
});
it('exports only reviewed fields, omitting private paths, provider metadata and project identifiers', async () => {
  const { load, id, ids, user } = season([1]);
  await createAsset({
    projectId: ids[0],
    type: 'script',
    name: '剧本',
    data: {
      title: '微光',
      synopsis: '/home/sample/private',
      shots: [
        {
          shotNumber: 2,
          dialogue: '晚安',
          provider: 'omit-me',
          sceneDescription: '/api/serve-file?key=example',
        },
      ],
    },
  });
  const { files, read, manifest } = await extract(await load());
  expect(manifest.withheld).toBe(3);
  expect(JSON.parse(read('E001/review.json'))).toMatchObject({
    score: 83,
    state: '需复核',
    items: [{ shot: 2, issue: '跨轴', suggestion: '' }],
  });
  const all = Object.keys(files).map(read).join('');
  for (const s of [user, id, ids[0], 'omit-me', '/home/', 'example.invalid', '/api/', '未导出标题'])
    expect(all).not.toContain(s);
  expect(all).toContain('晚安');
});
it('keeps silent shot offsets, applies mute and edited text, and rounds SRT across whole seconds', async () => {
  const { ids, load } = season([1]);
  const projectId = ids[0];
  await createAsset({
    projectId,
    type: 'script',
    name: '剧本',
    data: {
      shots: [
        { shotNumber: 1, duration: 1.9999 },
        { shotNumber: 2, duration: 1, dialogue: '原稿' },
        { shotNumber: 3, duration: 2, dialogue: '静音' },
        { shotNumber: 4, duration: 2, dialogue: '第四镜' },
      ],
    },
  });
  await applyTrackEdits(projectId, [
    {
      trackType: 'subtitle',
      segmentKey: 'subtitle-shot-2',
      customText: '改稿',
      startOffsetSec: 0.25,
      durationOverrideSec: 0.75,
    },
    { trackType: 'subtitle', segmentKey: 'subtitle-shot-3', muted: true },
  ]);
  const { read } = await extract(await load());
  expect(read('E001/subtitles.srt')).toBe(
    '1\n00:00:02,250 --> 00:00:03,000\n改稿\n\n2\n00:00:05,000 --> 00:00:07,000\n第四镜\n',
  );
  expect(read('E001/script.json')).toContain('原稿');
});
it('supports legacy project scripts and never substitutes a translation for the original', async () => {
  const { ids, load } = season([1]);
  db.prepare('UPDATE projects SET script_data=? WHERE id=?').run(
    JSON.stringify({ shots: [{ shotNumber: 1, dialogue: '原稿' }] }),
    ids[0],
  );
  await createAsset({
    projectId: ids[0],
    name: 'script-ru',
    type: 'script',
    data: { shots: [{ shotNumber: 1, dialogue: 'translation' }] },
  });
  const { read } = await extract(await load());
  expect(read('E001/subtitles.srt')).toContain('原稿');
  expect(read('E001/script.json')).not.toContain('translation');
});
it('rejects unbounded gaps and ambiguous shot numbers without writing a partial archive', async () => {
  expect((await season([1, 9000000]).load()).status).toBe(422);
  const { ids, load } = season([3]);
  await createAsset({
    projectId: ids[0],
    type: 'script',
    name: '剧本',
    data: { shots: [{ shotNumber: 1 }, { shotNumber: 1 }] },
  });
  expect((await load()).status).toBe(422);
});
