import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { createAsset, listAssetsByType } from '@/lib/repos/asset-repo';
import { GET, POST } from '@/app/api/projects/[id]/dialogue-timing/route';
import { adoptTake } from '@/lib/voice-retake';
import { currentRecording, decodeDialogue } from '@/lib/dialogue-recording';
import { maxFrames, monoWav } from '@/lib/dialogue-timing';

it('allows exactly 60 seconds and gives a recovery action for a longer edited take', async () => {
  const wav = (frames: number) => Buffer.from(monoWav(new Int16Array(frames)));
  expect((await decodeDialogue(wav(maxFrames))).length).toBe(maxFrames);
  await expect(decodeDialogue(wav(maxFrames + 1))).rejects.toMatchObject({
    status: 422,
    message: expect.stringContaining('气口前原声'),
  });
});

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
    return new Request('http://localhost/api/projects/' + id + '/dialogue-timing?shot=1', {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
  };

  return { id, owner, editor, reader, stranger, ctx, request };
}
const line = '乐山，下车。';
async function dialog(id: string) {
  await createAsset({
    projectId: id,
    type: 'script',
    name: '剧本',
    data: { shots: [{ shotNumber: 1, characters: ['阿雨'], dialogue: line }] },
  });
}
it('checks project access before rendering and saving and refuses a browser-supplied source', async () => {
  const x = setup();
  await dialog(x.id);
  expect((await GET(x.request(x.stranger), x.ctx)).status).toBeGreaterThanOrEqual(403);
  expect((await POST(x.request(x.reader, {}), x.ctx)).status).toBe(403);
  expect((await POST(x.request(x.editor, { url: 'file:///not-a-source', marks: [] }), x.ctx)).status).toBe(
    400,
  );
  expect((await GET(x.request(x.owner), x.ctx)).status).toBe(409);
  const row = {
    projectId: x.id,
    type: 'shot-audio',
    shotNumber: 1,
    name: '待核',
    data: { text: line, speaker: '阿雨' },
  };
  await createAsset({ ...row, mediaUrls: ['https://example.invalid/audio.wav'] });
  const out = await GET(x.request(x.reader), x.ctx);
  expect(out.status).toBe(422);
  expect(out.headers.get('cache-control')).toContain('no-store');
  expect(await out.text()).not.toContain('example.invalid');
  await createAsset({ ...row, mediaUrls: [] });
  await expect(currentRecording(x.id, 1)).rejects.toMatchObject({ status: 409 });
  expect(await listAssetsByType(x.id, 'shot-audio-take')).toEqual([]);
});
it('rejects a replaced line, changed speaker, or out-of-range shot before attempting to decode', async () => {
  for (const data of [
    { text: '我走了。', speaker: '阿雨' },
    { text: line, speaker: '小开' },
  ]) {
    const x = setup();
    await dialog(x.id);
    await createAsset({
      projectId: x.id,
      type: 'shot-audio',
      shotNumber: 1,
      name: '旧',
      data,
      mediaUrls: [],
    });
    await expect(currentRecording(x.id, 1)).rejects.toMatchObject({ status: 409 });
    await expect(currentRecording(x.id, 0)).rejects.toMatchObject({ status: 400 });
  }
});

it('cannot adopt a timing take against a different script or actor', async () => {
  const x = setup();
  await dialog(x.id);
  const take = await createAsset({
    projectId: x.id,
    type: 'shot-audio-take',
    shotNumber: 1,
    name: '旧',
    data: { deliveryLabel: '气口版', text: line, speaker: '小开' },
    mediaUrls: [],
  });
  expect(await adoptTake(x.id, take.id)).toMatchObject({ ok: false });
  expect(await listAssetsByType(x.id, 'shot-audio')).toHaveLength(0);
});
