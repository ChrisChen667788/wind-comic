import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { createAsset, listAssetsByType } from '@/lib/repos/asset-repo';
import { GET, POST } from '@/app/api/projects/[id]/dialogue-overrun/route';
import { measureOverrun } from '@/lib/dialogue-overrun';

function setup() {
  const id = randomUUID(),
    owner = randomUUID(),
    editor = randomUUID(),
    reader = randomUUID(),
    stranger = randomUUID();
  for (const user of [owner, editor, reader, stranger]) {
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','speaker','member',?)",
    ).run(user, user + '@example.invalid', now());
  }
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at,script_language) VALUES(?,?,'试音','active',?,?,'zh')",
  ).run(id, owner, now(), now());
  for (const [user, role] of [
    [editor, 'editor'],
    [reader, 'viewer'],
  ]) {
    db.prepare(
      'INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,?,?)',
    ).run(randomUUID(), id, user, role, now());
  }
  const ctx = { params: Promise.resolve({ id }) };
  const request = (user: string, body?: unknown) => {
    const token = signToken(
      db.prepare('SELECT * FROM users WHERE id=?').get(user) as Parameters<typeof signToken>[0],
    );
    return new Request('http://localhost/api/projects/' + id + '/dialogue-overrun?shot=1', {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
  };

  return { id, owner, editor, reader, stranger, ctx, request };
}
const rows = [
  { shot: 11, durationMs: 600, speaker: '阿雨', dialogue: '我回来。', offsetMs: 175 },
  { shot: 22, durationMs: 1500, speaker: '小林', dialogue: '好。', offsetMs: 150 },
  { shot: 33, durationMs: 500, speaker: '', dialogue: '', offsetMs: 0 },
  { shot: 44, durationMs: 900, speaker: '阿雨', dialogue: '到了。', offsetMs: 0 },
];
it('preserves the neighbor entry and measures speech including its pre-roll only once', () => {
  const report = measureOverrun(rows, 11, 1000);
  expect(report).toMatchObject({ voiceMs: 1000, overMs: 400, extendedMs: 1000, voiceEnd: 1000 });
  expect(report.next).toEqual({ shot: 22, speaker: '小林', entryMs: 750, overlapMs: 250 });
  expect(report.conflicts).toEqual([report.next]);
  expect(rows[0].durationMs).toBe(600);
  expect(rows[1].offsetMs).toBe(150);
});
it('separates picture overrun from crossing a dialogue entry, skips silent cuts and includes later collisions', () => {
  expect(measureOverrun(rows, 11, 750)).toMatchObject({ overMs: 150, conflicts: [] });
  expect(measureOverrun(rows, 11, 3200).conflicts.map((x) => x.shot)).toEqual([22, 44]);
  expect(measureOverrun(rows, 22, 2000)).toMatchObject({
    startMs: 600,
    overMs: 500,
    next: { shot: 44, entryMs: 2600 },
    conflicts: [],
  });
  expect(measureOverrun(rows, 44, 300)).toMatchObject({ overMs: 0, extendedMs: 900, next: null });
});
it('blocks ambiguous numbering and invalid time ranges before rendering', () => {
  expect(() => measureOverrun(rows, 9, 1000)).toThrow();
  expect(() => measureOverrun([...rows, rows[0]], 11, 1000)).toThrow();
  expect(() => measureOverrun([{ ...rows[0], durationMs: NaN }], 11, 1000)).toThrow();
  expect(() => measureOverrun(rows, 11, 61000)).toThrow();
});
it('requires project access for review, editing and media export without borrowing external audio', async () => {
  const x = setup();
  expect((await GET(x.request(x.stranger), x.ctx)).status).toBeGreaterThanOrEqual(403);
  for (const preview of [undefined, 'video', 'audio'])
    expect((await POST(x.request(x.reader, { shot: 1, preview, revision: 'old' }), x.ctx)).status).toBe(403);
  await createAsset({
    projectId: x.id,
    type: 'script',
    name: '测试',
    data: { shots: [{ shotNumber: 1, characters: ['阿雨', '小林'], duration: 0.6, dialogue: '等我。' }] },
  });
  await createAsset({
    projectId: x.id,
    type: 'shot-audio',
    name: '外链',
    shotNumber: 1,
    data: { text: '等我。', speaker: '阿雨' },
    mediaUrls: ['https://example.invalid/test.mp3'],
  });
  expect((await GET(x.request(x.owner), x.ctx)).status).toBe(422);
  expect(await listAssetsByType(x.id, 'dialogue-cut-note')).toHaveLength(0);
});
