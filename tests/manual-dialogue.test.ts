import { expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { createAsset, listAssetsByType } from '@/lib/repos/asset-repo';
import { GET, POST } from '@/app/api/projects/[id]/manual-dialogue/route';
import { adoptTake } from '@/lib/voice-retake';
import { listConsent } from '@/lib/repos/consent-log-repo';
import { applyOffset, maxUpload } from '@/lib/manual-dialogue';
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
    return new Request('http://localhost/api/projects/' + id + '/manual-dialogue?shot=1', {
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
it('aligns without stretching, trimming, changing the source or accepting oversized takes', () => {
  const pcm = new Int16Array(24000).fill(7500);
  const out = applyOffset(pcm, 175);
  expect(out.length).toBe(28200);
  expect(out.slice(0, 4200).every((x) => x === 0)).toBe(true);
  expect(out.slice(4200).every((x, i) => x === pcm[i])).toBe(true);
  expect(applyOffset(pcm, 0)).not.toBe(pcm);
  for (const n of [-1, 30.5, 10001, Infinity]) expect(() => applyOffset(pcm, n)).toThrow();
  expect(() => applyOffset(new Int16Array(60 * 24000), 1)).toThrow();
});
it('requires the producer, declaration and active take before storing a file or recording consent', async () => {
  const x = setup();
  await dialog(x.id);
  for (const u of [x.editor, x.reader, x.stranger]) {
    expect((await GET(x.request(u), x.ctx)).status).toBe(403);
    expect((await POST(x.request(u, {}), x.ctx)).status).toBe(403);
  }
  expect((await POST(x.request(x.owner, {}), x.ctx)).status).toBe(422);
  const req = (offset: string, huge = false) => {
    const headers = x.request(x.owner).headers;
    headers.set('X-Recording-Consent', 'project-dialogue-v1');
    headers.set('If-Match', 'a'.repeat(64));
    if (huge) headers.set('Content-Length', String(maxUpload + 1));
    return new Request('http://localhost/?shot=1&offset=' + offset, {
      method: 'POST',
      headers,
      body: new Uint8Array([1, 2, 3]),
    });
  };
  expect((await POST(req('-1'), x.ctx)).status).toBe(400);
  expect((await POST(req('0', true), x.ctx)).status).toBe(413);
  expect((await POST(req('0'), x.ctx)).status).toBe(409);
  expect(await listConsent(x.owner, 'dialogue_replacement')).toEqual([]);
  expect(await listAssetsByType(x.id, 'shot-audio-take')).toEqual([]);
});
it('does not switch to a missing imported file or alter adjacent active versions', async () => {
  const x = setup();
  await dialog(x.id);
  for (const n of [1, 2])
    await createAsset({
      projectId: x.id,
      type: 'shot-audio',
      name: '旧',
      shotNumber: n,
      data: { text: line, speaker: '阿雨' },
    });
  const source = await listAssetsByType(x.id, 'shot-audio');
  const imported = await createAsset({
    projectId: x.id,
    type: 'shot-audio-take',
    name: '补录',
    shotNumber: 1,
    data: { text: line, speaker: '阿雨', deliveryLabel: '真人补录', manual: { key: 'missing' } },
    mediaUrls: [],
  });
  expect((await adoptTake(x.id, imported.id)).ok).toBe(false);
  expect(await listAssetsByType(x.id, 'shot-audio')).toEqual(source);
});
