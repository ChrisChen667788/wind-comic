import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { db, now } from '@/lib/db';
import { handoffFormat, handoffLimits } from '@/lib/handoff-format';
import * as route from '@/app/api/projects/import-handoff/checkpoint/route';
const state = vi.hoisted(() => ({ sub: '', dir: '', put: vi.fn() }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => (state.sub ? state : null) }));
vi.mock('@/lib/storage', async (load) => ({
  ...(await load<typeof import('@/lib/storage')>()),
  storagePut: state.put,
  ensureLocalCopy: async (key: string, ext: string) => {
    const path = join(state.dir, key + ext);
    return (await import('node:fs')).existsSync(path) ? path : null;
  },
}));
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
let id: string, body: string, file: string, bytes: Buffer;
const send = (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', content?: string | Buffer) =>
  route[method](
    new Request('http://localhost/api/projects/import-handoff/checkpoint', {
      method,
      headers: { 'x-wind-import': 'resume-copy', 'x-wind-session': id, 'x-wind-file': file },
      body:
        method === 'DELETE'
          ? undefined
          : content === undefined
            ? method === 'PUT'
              ? Uint8Array.from(bytes)
              : body
            : typeof content === 'string'
              ? content
              : Uint8Array.from(content),
    }),
  );
const count = () => db.prepare('SELECT id FROM projects WHERE user_id=?').all(state.sub).length;
const user = () => {
  const sub = randomUUID();
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','Test','member',?)",
  ).run(sub, sub + '@example.invalid', now());
  return sub;
};
beforeEach(async () => {
  id = randomUUID();
  state.sub = user();
  state.dir = mkdtempSync(join(tmpdir(), 'resume-copy-'));
  bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } })
    .webp()
    .toBuffer();
  const sha256 = hash(bytes);
  file = 'media/' + sha256 + '.webp';
  const entry = { kind: 'prop', shot: null, name: '灯', state: 'ready', bytes: bytes.length, sha256, file };
  body = JSON.stringify({
    format: handoffFormat,
    version: 1,
    title: '风',
    synopsis: '',
    withheld: 0,
    shots: [],
    media: [entry, entry],
  });
  state.put.mockReset().mockImplementation(async (b: Buffer) => {
    writeFileSync(join(state.dir, hash(b).slice(0, 32) + '.webp'), b);
    return { url: '/api/serve-file?key=' + hash(b).slice(0, 32) };
  });
});
afterEach(() => rmSync(state.dir, { recursive: true, force: true }));
it('reuses saved files and returns the committed project on replay, including after a lost receipt', async () => {
  expect(await (await send('POST')).json()).toEqual({ saved: [], total: 1 });
  expect((await send('PATCH')).status).toBe(409);
  expect(await (await send('PUT')).json()).toEqual({ saved: [file], total: 1 });
  expect(await (await send('POST')).json()).toEqual({ saved: [file], total: 1 });
  await send('PUT');
  expect(state.put).toHaveBeenCalledTimes(1);
  const copy = await (await send('PATCH')).json();
  expect(copy.projectId).toBeTruthy();
  for (const op of ['POST', 'PATCH', 'DELETE'] as const) expect(await (await send(op)).json()).toEqual(copy);
  expect(count()).toBe(1);
  expect(
    db.prepare("SELECT id FROM project_assets WHERE project_id=? AND type='prop'").all(copy.projectId),
  ).toHaveLength(2);
});
it('separates accounts, rejects changed manifests and never exposes the first user’s saved files', async () => {
  const owner = state.sub;
  await send('POST');
  await send('PUT');
  state.sub = user();
  for (const op of ['POST', 'PUT', 'PATCH'] as const) expect((await send(op)).status).toBe(404);
  await send('DELETE');
  state.sub = '';
  expect((await send('POST')).status).toBe(401);
  state.sub = owner;
  expect((await send('PATCH', body.replace('风', '云'))).status).toBe(409);
  expect(await (await send('POST')).json()).toEqual({ saved: [file], total: 1 });
});
it('rechecks file digests and limits on the server and will not commit a missing object', async () => {
  expect(
    (await send('POST', body.replaceAll('"bytes":' + bytes.length, '"bytes":' + (handoffLimits.single + 1))))
      .status,
  ).toBe(413);
  await send('POST');
  expect((await send('PUT', Buffer.alloc(bytes.length))).status).toBe(400);
  expect(state.put).not.toHaveBeenCalled();
  await send('PUT');
  unlinkSync(join(state.dir, hash(bytes).slice(0, 32) + '.webp'));
  expect((await send('PATCH')).status).toBe(409);
  expect((await (await send('POST')).json()).saved).toEqual([]);
  expect(count()).toBe(0);
  expect((await send('PUT')).status).toBe(200);
  expect((await send('PATCH')).status).toBe(200);
});
it('cancels even when storage is busy, without creating a draft or clobbering another writer', async () => {
  await send('POST');
  let done!: () => void;
  state.put.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        done = () => resolve({ url: 'stored' });
      }),
  );
  const pending = send('PUT');
  await vi.waitFor(() => expect(state.put).toHaveBeenCalledOnce());
  expect((await send('PUT')).status).toBe(409);
  expect(await (await send('DELETE')).json()).toEqual({ cancelled: true });
  done();
  expect((await pending).status).toBe(409);
  expect((await send('PATCH')).status).toBe(404);
  expect(count()).toBe(0);
});
it('releases failed storage and stale leases and rolls back both the receipt and the project on failure', async () => {
  await send('POST');
  db.prepare("UPDATE handoff_imports SET lease='old',lease_until='2000' WHERE id=?").run(id);
  state.put.mockRejectedValueOnce(new Error('storage'));
  expect((await send('PUT')).status).toBe(503);
  await send('PUT');
  db.exec(
    "CREATE TEMP TRIGGER fail_receipt BEFORE UPDATE OF project_id ON handoff_imports BEGIN SELECT RAISE(ABORT,'fail'); END;",
  );
  try {
    expect((await send('PATCH')).status).toBe(503);
    expect(count()).toBe(0);
  } finally {
    db.exec('DROP TRIGGER fail_receipt');
  }
  expect((await send('PATCH')).status).toBe(200);
  expect(count()).toBe(1);
  expect(state.put).toHaveBeenCalledTimes(2);
});

it('never recreates an expired session when the browser requests a continuation', async () => {
  await send('POST');
  await send('PUT');
  await send('PATCH');
  db.prepare("UPDATE handoff_imports SET updated_at='2000' WHERE id=?").run(id);
  const retry = new Request('http://localhost/api/projects/import-handoff/checkpoint', {
    method: 'POST',
    body,
    headers: { 'x-wind-import': 'resume-copy', 'x-wind-session': id, 'x-wind-continue': '1' },
  });
  expect((await route.POST(retry)).status).toBe(404);
  expect(count()).toBe(1);
  expect(db.prepare('SELECT id FROM handoff_imports WHERE id=?').get(id)).toBeUndefined();
});

it('does not overwrite shared content on a corrupt stored object', async () => {
  await send('POST');
  await send('PUT');
  writeFileSync(join(state.dir, hash(bytes).slice(0, 32) + '.webp'), Buffer.alloc(bytes.length));
  expect((await send('PATCH')).status).toBe(422);
  expect((await send('POST')).status).toBe(422);
  expect(state.put).toHaveBeenCalledTimes(1);
  expect(count()).toBe(0);
});

it('restores v2 caption edits once through the resumable import transaction', async () => {
  body = JSON.stringify({
    ...JSON.parse(body),
    version: 2,
    shots: [{ number: 8, duration: 4, description: '', dialogue: '原对白', action: '', characters: [] }],
    subtitleEdits: [{ shot: 8, offset: 0.25, duration: 1, muted: true, text: '修订字幕' }],
  });
  expect((await send('POST')).ok).toBe(true);
  expect((await send('PUT')).ok).toBe(true);
  expect((await send('POST')).ok).toBe(true);
  const copy = await (await send('PATCH')).json();
  expect(copy.projectId).toBeTruthy();
  expect(await (await send('PATCH')).json()).toEqual(copy);
  expect(
    db
      .prepare(
        'SELECT segment_key,muted,start_offset_sec,duration_override_sec,custom_text FROM project_track_edits WHERE project_id=?',
      )
      .all(copy.projectId),
  ).toEqual([
    {
      segment_key: 'subtitle-shot-8',
      muted: 1,
      start_offset_sec: 0.25,
      duration_override_sec: 1,
      custom_text: '修订字幕',
    },
  ]);
});
