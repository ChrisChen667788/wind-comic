import { expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db, now } from '@/lib/db';
import { signToken } from '@/app/api/auth/lib';
import { createAsset } from '@/lib/repos/asset-repo';
import { GET, POST } from '@/app/api/projects/[id]/clip-trim/route';
import { trimSnap, validRange } from '@/lib/clip-trim';
import * as media from '@/lib/clip-trim-media';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { resolveFFmpegPath } from '@/lib/ffmpeg-bin';
import { serveFilePathUrl } from '@/lib/serve-file-sign';
import { projectRights, setRights } from '@/lib/repos/asset-rights';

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
    return new Request('http://localhost/api/projects/' + id + '/clip-trim', {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
  };

  return { id, owner, editor, reader, stranger, ctx, request };
}
it('snaps near actual edges but permits manual one-frame ranges', () => {
  expect(trimSnap(2, [0, 5])).toBe(0);
  expect(trimSnap(7, [0, 10])).toBe(7);
  expect(trimSnap(9, [0, 10])).toBe(10);
  expect(validRange({ start: 9, end: 10 }, 10)).toBe(true);
  for (const range of [
    { start: -1, end: 4 },
    { start: 1.2, end: 3 },
    { start: 2, end: 2 },
    { start: 2, end: 11 },
    { start: NaN, end: 6 },
    null,
  ])
    expect(validRange(range, 10)).toBe(false);
});
it('limits listings to exporters, hides file URLs and rechecks purpose and changes', async () => {
  const { id, owner, editor, reader, stranger, ctx, request } = setup();
  for (const who of [reader, stranger]) {
    expect((await GET(request(who), ctx)).status).toBe(403);
    expect((await POST(request(who, {}), ctx)).status).toBe(403);
  }
  expect((await GET(new Request('http://localhost/'), ctx)).status).toBe(401);
  await createAsset({
    projectId: id,
    type: 'video',
    shotNumber: 7,
    mediaUrls: ['https://example.invalid/clip.mp4', '/api/serve-file?key=unregistered.mp4'],
    name: 'shot',
    data: {},
  });
  const load = async () => (await (await GET(request(editor), ctx)).json()).items;
  const offer = await load();
  expect(offer).toHaveLength(2);
  expect(offer[0].issue).toContain('本机');
  expect(offer[1].issue).toContain('登记');
  expect(JSON.stringify(offer)).not.toMatch(/example.invalid|unregistered/);
  const action = (snapshot: object, purpose = 'internal') =>
    POST(request(editor, { ...snapshot, purpose, action: 'preview' }), ctx);
  expect((await action(offer[0])).status).toBe(422);
  expect((await action(offer[1], 'unknown')).status).toBe(400);
  expect((await action(offer[1], 'public')).status).toBe(409);
  for (const row of (await projectRights(id, 'internal')).rows)
    await setRights(id, { ...row, scope: 'internal', source: '原创', expires: '' });
  expect((await action(offer[1])).status).toBe(409);
  expect((await action((await load())[1])).status).toBe(422);
  expect(
    (await POST(request(owner, { purpose: 'internal', action: 'export', url: 'file:///never' }), ctx)).status,
  ).toBe(400);
});
it('decodes a true trim, blocks changed bytes and checks the caller again after rendering', async () => {
  const { id, editor, ctx, request } = setup(),
    dir = mkdtempSync(join(tmpdir(), 'wc-clip-test-'));
  try {
    const filename = join(dir, 'test.mp4');
    execFileSync(resolveFFmpegPath(), [
      '-nostdin',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=96x64:d=0.5:r=24',
      '-threads',
      '1',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      filename,
    ]);
    await createAsset({
      projectId: id,
      type: 'video',
      shotNumber: 3,
      mediaUrls: [serveFilePathUrl(filename)],
      name: 'shot',
      data: {},
    });
    for (const row of (await projectRights(id, 'internal')).rows)
      await setRights(id, { ...row, scope: 'internal', source: '原创', expires: '' });
    const { items } = await (await GET(request(editor), ctx)).json();
    expect(items[0].issue).toBe('');
    const submit = (data: object) =>
      POST(request(editor, { ...items[0], action: 'preview', purpose: 'internal', ...data }), ctx);
    const original = readFileSync(filename);
    const res = await submit({});
    expect(res.status).toBe(200);
    const { frames, stamp } = await res.json();
    expect(frames).toBe(12);
    const input = { action: 'export', stamp, range: { start: 1, end: 12 } };
    expect((await submit({ ...input, range: { start: 1, end: 13 } })).status).toBe(400);
    const output = await submit(input);
    expect(output.status).toBe(200);
    expect(output.headers.get('content-type')).toBe('video/mp4');
    const check = await media.trimLocal(Buffer.from(await output.arrayBuffer()), { action: 'preview' });
    expect(check).toMatchObject({ frames: 11, rate: '24/1', sound: false });
    expect(readFileSync(filename)).toEqual(original);
    writeFileSync(filename, Buffer.concat([original, Buffer.from([0])]));
    expect((await submit(input)).status).toBe(409);
    writeFileSync(filename, original);
    const render = vi.spyOn(media, 'trimLocal').mockImplementationOnce(async () => {
      db.prepare('DELETE FROM project_collaborators WHERE project_id=? AND user_id=?').run(id, editor);
      return Buffer.from('discard');
    });
    try {
      expect((await submit(input)).status).toBe(403);
    } finally {
      render.mockRestore();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
