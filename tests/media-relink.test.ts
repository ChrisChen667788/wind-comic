import { it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { rmSync, writeFileSync, readFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import sharp from 'sharp';
import { db, now } from '@/lib/db';
import { createAsset, getAsset, updateAsset } from '@/lib/repos/asset-repo';
import { createProject, deleteProjectCascade } from '@/lib/repos/project-repo';
import { serveFilePathUrl } from '@/lib/serve-file-sign';
import { LOCAL_STORAGE_ROOT } from '@/lib/storage';
import { maxRelinkBytes } from '@/lib/media-relink-format';
import * as route from '@/app/api/projects/[id]/media-relink/route';

const state = vi.hoisted(() => ({ sub: '', remote: false }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => (state.sub ? state : null) }));
vi.mock('@/lib/storage', async (load) => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  return {
    ...(await load<typeof import('@/lib/storage')>()),
    LOCAL_STORAGE_ROOT: mkdtempSync(join(tmpdir(), 'restore-check-')),
    isS3Mode: () => state.remote,
  };
});
const hash = (s: Buffer | string) => createHash('sha256').update(s).digest('hex');
const address = (s: Buffer) => '/api/serve-file?key=' + hash(s).slice(0, 32);
let id: string, owner: string, bytes: Buffer, path: string;
const send = (method: 'GET' | 'POST' | 'PUT', ref = '', body?: Buffer, extra: Record<string, string> = {}) =>
  route[method](
    new Request('http://localhost/api/projects/' + id + '/media-relink', {
      method,
      headers: {
        'x-wind-relink': method === 'POST' ? 'remember' : 'restore',
        'x-wind-reference': ref,
        ...extra,
      },
      body: body ? Uint8Array.from(body) : undefined,
    }),
    { params: Promise.resolve({ id }) },
  );
const scan = async () => {
  const r = await send('GET');
  expect(r.status).toBe(200);
  return r.json();
};
beforeEach(async () => {
  state.sub = owner = randomUUID();
  state.remote = false;
  db.prepare(
    "INSERT INTO users(id,email,name,role,password_hash,created_at) VALUES(?,?,'test','member','x',?)",
  ).run(owner, owner + '@example.invalid', now());
  id = (await createProject({ userId: owner, title: 'Draft' })).id;
  bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'green' } })
    .png()
    .toBuffer();
  mkdirSync(LOCAL_STORAGE_ROOT, { recursive: true });
  path = join(LOCAL_STORAGE_ROOT, 'original.png');
});
afterEach(() => {
  for (const file of readdirSync(LOCAL_STORAGE_ROOT)) rmSync(join(LOCAL_STORAGE_ROOT, file), { force: true });
  vi.unstubAllGlobals();
});
afterAll(() => rmSync(LOCAL_STORAGE_ROOT, { recursive: true, force: true }));
it('recovers missing content-addressed files without requiring a pre-move index or mutating shared references', async () => {
  const url = address(bytes);
  const row = await createAsset({
    projectId: id,
    name: 'frame',
    type: 'storyboard',
    shotNumber: 1,
    persistentUrl: url,
  });
  await createAsset({ projectId: id, name: 'cover', type: 'cover', mediaUrls: [url] });
  const original = await getAsset(row.id);
  const report = await scan();
  expect(report.missing).toHaveLength(2);
  expect(report.missing[0]).toMatchObject({ full: false, match: hash(hash(bytes).slice(0, 32)) });
  expect(JSON.stringify(report)).not.toContain(hash(bytes).slice(0, 32));
  const ref = report.missing[0].ref;
  expect((await send('PUT', ref, Buffer.alloc(bytes.length))).status).toBe(422);
  expect(readdirSync(LOCAL_STORAGE_ROOT)).toEqual([]);
  expect((await send('PUT', ref, bytes)).status).toBe(200);
  expect(readFileSync(join(LOCAL_STORAGE_ROOT, hash(bytes).slice(0, 32) + '.png'))).toEqual(bytes);
  expect((await scan()).missing).toHaveLength(0);
  expect(await getAsset(row.id)).toEqual(original);
  expect((await send('PUT', ref, bytes)).status).toBe(409);
});
it('remembers full content, rebinds a moved signed original and preserves other attachments', async () => {
  writeFileSync(path, bytes);
  const url = serveFilePathUrl(path);
  const row = await createAsset({
    projectId: id,
    type: 'character',
    name: 'private',
    mediaUrls: [url, 'https://outside.invalid/frame'],
  });
  const before = await getAsset(row.id);
  const net = vi.fn();
  vi.stubGlobal('fetch', net);
  expect(await (await send('POST')).json()).toMatchObject({ recorded: 1 });
  rmSync(path);
  expect(await (await send('POST')).json()).toMatchObject({ recorded: 0, retained: 1 });
  const info = await scan();
  expect(JSON.stringify(info)).not.toMatch(/private|original|outside|sig=|http|serve-file/);
  expect(info.missing[0]).toMatchObject({ full: true, match: hash(hash(bytes)), bytes: bytes.length });
  expect((await send('PUT', info.missing[0].ref, bytes)).status).toBe(200);
  expect(await getAsset(row.id)).toMatchObject({
    persistent_url: address(bytes),
    version: before?.version,
    updated_at: before?.updated_at,
  });
  expect(JSON.parse((await getAsset(row.id))!.media_urls!)).toEqual([
    address(bytes),
    'https://outside.invalid/frame',
  ]);
  expect(existsSync(path)).toBe(false);
  expect(net).not.toHaveBeenCalled();
  await deleteProjectCascade(id, owner);
  expect(db.prepare('SELECT 1 FROM project_media_index WHERE project_id=?').get(id)).toBeUndefined();
});
it('refuses a stale selection and will not overwrite an original that reappears', async () => {
  writeFileSync(path, bytes);
  const row = await createAsset({
    projectId: id,
    type: 'prop',
    name: 'prop',
    mediaUrls: [serveFilePathUrl(path)],
  });
  await send('POST');
  rmSync(path);
  const ref = (await scan()).missing[0].ref;
  writeFileSync(path, 'new content');
  expect((await send('PUT', ref, bytes)).status).toBe(409);
  expect(readFileSync(path, 'utf8')).toBe('new content');
  rmSync(path);
  await updateAsset(row.id, { mediaUrls: [serveFilePathUrl(path + '.changed')] });
  expect((await send('PUT', ref, bytes)).status).toBe(409);
  expect(await scan()).toMatchObject({ unverified: 1, missing: [] });
  expect(readdirSync(LOCAL_STORAGE_ROOT)).toEqual([]);
});
it('does not expose or repair other projects, unsigned paths or superseded storyboards', async () => {
  const old = await createAsset({
    projectId: id,
    type: 'storyboard',
    name: 'old',
    shotNumber: 1,
    persistentUrl: address(bytes),
  });
  db.prepare("UPDATE project_assets SET created_at='2000-01-01' WHERE id=?").run(old.id);
  await createAsset({
    projectId: id,
    type: 'storyboard',
    name: 'current',
    shotNumber: 1,
    mediaUrls: ['https://outside.invalid/url'],
  });
  await createAsset({
    projectId: id,
    type: 'audio',
    name: 'invalid',
    mediaUrls: ['/api/serve-file?path=' + encodeURIComponent(path)],
  });
  await createAsset({
    projectId: (await createProject({ userId: owner, title: 'other' })).id,
    type: 'cover',
    name: 'other',
    persistentUrl: address(bytes),
  });
  expect((await scan()).missing).toEqual([]);
  for (const op of ['GET', 'POST', 'PUT'] as const) {
    state.sub = 'other';
    expect((await send(op)).status).toBe(403);
    state.sub = '';
    expect((await send(op)).status).toBe(401);
  }
});
it('checks confirmation, declared length, actual media and storage mode before restoring', async () => {
  const raw = Buffer.from('<html>not an image</html>');
  await createAsset({ projectId: id, type: 'prop', name: 'prop', persistentUrl: address(raw) });
  const ref = (await scan()).missing[0].ref;
  expect((await send('PUT', ref, raw, { 'x-wind-relink': '' })).status).toBe(400);
  expect((await send('PUT', ref, raw, { 'content-length': String(maxRelinkBytes + 1) })).status).toBe(413);
  expect((await send('PUT', ref, raw)).status).toBe(415);
  state.remote = true;
  expect((await send('GET')).status).toBe(409);
  expect((await send('PUT', ref, raw)).status).toBe(409);
  expect(readdirSync(LOCAL_STORAGE_ROOT)).toEqual([]);
});
it('keeps the original digest when a different file appears under the same signed path', async () => {
  writeFileSync(path, bytes);
  const row = await createAsset({
    projectId: id,
    name: 'multi',
    type: 'prop',
    mediaUrls: ['https://outside.invalid/one', serveFilePathUrl(path)],
  });
  await send('POST');
  const changed = Buffer.from(bytes);
  changed[changed.length - 1] ^= 1;
  writeFileSync(path, changed);
  expect(await (await send('POST')).json()).toMatchObject({ changed: 1, recorded: 0 });
  rmSync(path);
  const [target] = (await scan()).missing;
  expect(target.slot).toBe(1);
  expect((await send('PUT', target.ref, changed)).status).toBe(422);
  expect((await send('PUT', target.ref, bytes)).status).toBe(200);
  const result = await getAsset(row.id);
  expect(result?.persistent_url).toBeNull();
  expect(JSON.parse(result!.media_urls!)).toEqual(['https://outside.invalid/one', address(bytes)]);
});
it('shares an identical managed original, but refuses to reuse a corrupt storage object', async () => {
  writeFileSync(path, bytes);
  await createAsset({ projectId: id, type: 'prop', name: 'prop', mediaUrls: [serveFilePathUrl(path)] });
  await send('POST');
  rmSync(path);
  const [target] = (await scan()).missing;
  const destination = join(LOCAL_STORAGE_ROOT, hash(bytes).slice(0, 32) + '.png');
  const broken = Buffer.alloc(bytes.length);
  writeFileSync(destination, broken);
  expect((await send('PUT', target.ref, bytes)).status).toBe(409);
  expect(readFileSync(destination)).toEqual(broken);
  writeFileSync(destination, bytes);
  expect((await send('PUT', target.ref, bytes)).status).toBe(200);
  expect(readdirSync(LOCAL_STORAGE_ROOT)).toHaveLength(1);
});
it('requires edit permission to capture, find, or bind files', async () => {
  await createAsset({ projectId: id, type: 'prop', name: 'prop', persistentUrl: address(bytes) });
  const [target] = (await scan()).missing;
  state.sub = randomUUID();
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'viewer',?)",
  ).run(randomUUID(), id, state.sub, now());
  for (const role of ['viewer', 'commenter', 'editor']) {
    db.prepare('UPDATE project_collaborators SET role=? WHERE project_id=? AND user_id=?').run(
      role,
      id,
      state.sub,
    );
    for (const op of ['GET', 'POST', 'PUT'] as const) {
      const answer = await send(op, target.ref, op === 'PUT' ? bytes : undefined);
      expect(answer.status).toBe(role === 'editor' ? 200 : 403);
    }
  }
});

it('a concurrent capture cannot silently replace the first saved index', async () => {
  writeFileSync(path, bytes);
  await createAsset({ projectId: id, type: 'cover', name: 'cover', persistentUrl: serveFilePathUrl(path) });
  // Both scans read the empty index before either returns from inventory I/O.
  const captures = await Promise.all([send('POST'), send('POST')]);
  expect(captures.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await send('POST')).status).toBe(200);
  rmSync(path);
  expect((await scan()).missing[0]).toMatchObject({ match: hash(hash(bytes)), full: true });
});
