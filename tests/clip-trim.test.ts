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

it('checks the original, purpose and current grant even on a proxy cache hit', async () => {
  const { id, editor, reader, ctx, request } = setup();
  const dir = mkdtempSync(join(tmpdir(), 'wc-proxy-test-'));
  try {
    const filename = join(dir, 'sample.mp4');
    execFileSync(resolveFFmpegPath(), [
      '-nostdin',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=960x540:d=0.5:r=24',
      '-threads',
      '1',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      filename,
    ]);
    const original = readFileSync(filename);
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
    const payload = {
      ref: items[0].ref,
      revision: items[0].revision,
      action: 'proxy',
      purpose: 'internal',
      stamp: media.contentStamp(original),
    };
    const send = (extra = {}, who = editor) => POST(request(who, { ...payload, ...extra }), ctx);
    expect((await send({ stamp: undefined })).status).toBe(400);
    expect((await send({ range: { start: 0, end: 2 } })).status).toBe(400);
    const first = await send();
    expect(first.status).toBe(200);
    expect(first.headers.get('x-proxy-cache')).toBe('miss');
    expect(first.headers.get('cache-control')).toContain('no-store');
    const data = Buffer.from(await first.arrayBuffer());
    const next = await send();
    expect(next.headers.get('x-proxy-cache')).toBe('hit');
    expect(Buffer.from(await next.arrayBuffer()).equals(data)).toBe(true);
    const { makeLocalProxy } = await import('@/lib/clip-proxy');
    expect((await makeLocalProxy('other-' + id, original, payload.stamp)).cached).toBe(false);
    expect((await send({ purpose: 'commercial' })).status).toBe(409);
    expect((await send({}, reader)).status).toBe(403);
    writeFileSync(filename, Buffer.concat([original, Buffer.from([0])]));
    expect((await send()).status).toBe(409);
    expect(
      (await send({ stamp: media.contentStamp(readFileSync(filename)) })).headers.get('x-proxy-cache'),
    ).toBe('miss');
    rmSync(filename);
    expect((await send()).status).toBe(422);
    expect((await send({ action: 'export', range: { start: 0, end: 3 } })).status).toBe(422);
    writeFileSync(filename, original);
    db.prepare('DELETE FROM project_collaborators WHERE project_id=? AND user_id=?').run(id, editor);
    expect((await send()).status).toBe(403);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

it('refuses missing, invalid and corrupt originals without touching a delivered film', async () => {
  const { id, owner, ctx, request } = setup();
  const dir = mkdtempSync(join(tmpdir(), 'wc-orig-test-'));
  try {
    const filename = join(dir, 'source.mp4');
    const { POST: render } = await import('@/app/api/projects/[id]/recompose/route');
    const { listAssetsByType } = await import('@/lib/repos/asset-repo');
    const send = (body: object) => render(request(owner, body), ctx);
    await createAsset({
      projectId: id,
      type: 'script',
      name: '剧本',
      data: {
        shots: [
          { shotNumber: 2, duration: 3, dialogue: '雨停了。' },
          { shotNumber: 4, duration: 3 },
        ],
      },
    });
    await createAsset({
      projectId: id,
      type: 'final_video',
      name: '之前的成片',
      mediaUrls: ['https://example.invalid/old.mp4'],
      data: {},
    });
    const previous = await listAssetsByType(id, 'final_video');
    const none = await send({});
    expect(none.status).toBe(409);
    expect(await none.json()).toMatchObject({ missingShots: [2, 4] });
    await createAsset({
      projectId: id,
      type: 'video',
      shotNumber: 2,
      name: 'test',
      mediaUrls: [serveFilePathUrl(filename)],
      data: {},
    });
    const missing = await send({ regenVoiceover: true, dropShots: [4] });
    expect(missing.status).toBe(409);
    expect(await missing.json()).toMatchObject({ missingShots: [2] });
    expect((await send({ keepShots: [4], dropShots: [4] })).status).toBe(400);
    writeFileSync(filename, Buffer.alloc(18));
    const usable = join(dir, 'valid.mp4');
    execFileSync(resolveFFmpegPath(), [
      '-nostdin',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=96x64:d=1:r=24',
      '-threads',
      '1',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      usable,
    ]);
    await createAsset({
      projectId: id,
      type: 'video',
      shotNumber: 4,
      name: 'valid',
      mediaUrls: [serveFilePathUrl(usable)],
      data: {},
    });
    const corrupt = await send({ keepShots: [2, 4] });
    expect(corrupt.status).toBe(409);
    const info = await corrupt.json();
    expect(info.missingShots).toEqual([2]);
    expect(JSON.stringify(info)).not.toContain(filename);
    expect(await listAssetsByType(id, 'final_video')).toEqual(previous);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

it('restores speed settings by project and clip, rejects stale edits, and encodes from the original only', async () => {
  const { id, editor, owner, reader, ctx, request } = setup();
  const dir = mkdtempSync(join(tmpdir(), 'wc-speed-'));
  try {
    const path = join(dir, 'in.mp4');
    execFileSync(resolveFFmpegPath(), [
      '-nostdin',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=160x90:d=2:r=24',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=500:sample_rate=48000:duration=2',
      '-c:a',
      'aac',
      '-c:v',
      'libx264',
      '-threads',
      '1',
      '-pix_fmt',
      'yuv420p',
      path,
    ]);
    const bytes = readFileSync(path);
    await createAsset({
      projectId: id,
      type: 'video',
      shotNumber: 3,
      mediaUrls: [serveFilePathUrl(path)],
      name: 'shot',
      data: {},
    });
    for (const row of (await projectRights(id, 'internal')).rows)
      await setRights(id, { ...row, scope: 'internal', source: '原创', expires: '' });
    const { items } = await (await GET(request(editor), ctx)).json();
    const preview = async () =>
      (await POST(request(editor, { ...items[0], purpose: 'internal', action: 'preview' }), ctx)).json();
    const first = await preview();
    expect(first.speed).toEqual({ revision: '', plan: null, changed: false });
    const plan = {
      audio: 'follow',
      points: [
        { frame: 0, speed: 1 },
        { frame: 12, speed: 0.5 },
        { frame: 36, speed: 2 },
      ],
    };
    const save = (speedRevision: string, by = editor, audio = 'follow') =>
      POST(
        request(by, {
          ...items[0],
          purpose: 'internal',
          stamp: first.stamp,
          action: 'speed-save',
          speedRevision,
          plan: { ...plan, audio },
        }),
        ctx,
      );
    const render = (speedRevision: string) =>
      POST(
        request(owner, {
          ...items[0],
          purpose: 'internal',
          stamp: first.stamp,
          action: 'speed-export',
          speedRevision,
          plan: { audio: 'mute', points: [] },
        }),
        ctx,
      );
    expect((await save('', reader)).status).toBe(403);
    expect((await render('')).status).toBe(409);
    const saved = await save('');
    expect(saved.status).toBe(200);
    const { revision } = await saved.json();
    expect((await preview()).speed).toEqual({ revision, plan, changed: false });
    expect((await save('', owner)).status).toBe(409);
    const reply = await render(revision);
    expect(reply.status).toBe(200);
    expect(reply.headers.get('content-disposition')).toContain('-speed.mp4');
    const verify = async (r: Response) =>
      media.trimLocal(Buffer.from(await r.arrayBuffer()), { action: 'preview' });
    expect(await verify(reply)).toMatchObject({ frames: 66, rate: '24/1', sound: true });
    const muted = await (await save(revision, owner, 'mute')).json();
    expect((await render(revision)).status).toBe(409);
    expect(await verify(await render(muted.revision))).toMatchObject({
      frames: 66,
      rate: '24/1',
      sound: false,
    });
    expect(readFileSync(path).equals(bytes)).toBe(true);
    writeFileSync(path, Buffer.concat([bytes, Buffer.from([0])]));
    expect((await render(muted.revision)).status).toBe(409);
    expect((await preview()).speed).toEqual({ revision: muted.revision, plan: null, changed: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 40000);

it('renders one-frame ends as true cuts or held frames, rechecking the second original', async () => {
  const { id, editor, reader, ctx, request } = setup(),
    dir = mkdtempSync(join(tmpdir(), 'wc-join-test-'));
  try {
    const stamps: string[] = [];
    for (const [i, c] of ['red', 'blue'].entries()) {
      const filename = join(dir, i + '.mp4');
      execFileSync(resolveFFmpegPath(), [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=' + c + ':s=160x90:d=1:r=24',
        '-c:v',
        'libx264',
        '-threads',
        '1',
        '-pix_fmt',
        'yuv420p',
        filename,
      ]);
      stamps.push(media.contentStamp(readFileSync(filename)));
      await createAsset({
        projectId: id,
        type: 'video',
        shotNumber: 1 + i,
        mediaUrls: [serveFilePathUrl(filename)],
        name: c,
        data: {},
      });
    }
    for (const row of (await projectRights(id, 'internal')).rows)
      await setRights(id, { ...row, scope: 'internal', source: '原创', expires: '' });
    const { items } = await (await GET(request(editor), ctx)).json();
    const right = { ...items[1], stamp: stamps[1] };
    const send = (choice: string, other = right, who = editor) =>
      POST(
        request(who, {
          ...items[0],
          action: 'join',
          purpose: 'internal',
          stamp: stamps[0],
          right: other,
          join: { left: { start: 2, end: 3 }, right: { start: 0, end: 1 }, frames: 6, choice },
        }),
        ctx,
      );
    expect((await send('cut', right, reader)).status).toBe(403);
    expect((await send('cut', { ...right, ref: items[0].ref })).status).toBe(400);
    expect((await send('hold', { ...right, revision: 'old' })).status).toBe(409);
    expect((await send('shorten')).status).toBe(400);
    for (const [choice, frames] of [
      ['hold', 8],
      ['cut', 2],
    ] as const) {
      const reply = await send(choice);
      expect(reply.status).toBe(200);
      const file = join(dir, choice + '.mp4');
      writeFileSync(file, Buffer.from(await reply.arrayBuffer()));
      const data = execFileSync(resolveFFmpegPath(), [
        '-v',
        'error',
        '-i',
        file,
        '-vf',
        'scale=1:1,format=rgb24',
        '-f',
        'rawvideo',
        '-',
      ]);
      expect(data.length).toBe(frames * 3);
      expect(data[0]).toBeGreaterThan(180);
      expect(data.at(-1)).toBeGreaterThan(180);
      for (let i = 0; i < data.length; i += 3) expect(data[i] + data[i + 2]).toBeGreaterThan(160);
    }
    writeFileSync(join(dir, '1.mp4'), readFileSync(join(dir, '0.mp4')));
    expect((await send('cut')).status).toBe(409);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
