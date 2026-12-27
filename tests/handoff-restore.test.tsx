import { it, expect, afterEach, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { createHash, webcrypto } from 'node:crypto';
import { zipSync } from 'fflate';
import sharp from 'sharp';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { listProjectAssets, createAsset } from '@/lib/repos/asset-repo';
import { createProject, getOwnedProject } from '@/lib/repos/project-repo';
import { buildHandoff } from '@/lib/project-handoff';
import { POST } from '@/app/api/projects/import-handoff/route';
import { HandoffImport } from '@/components/project/handoff-import';
import { handoffFormat } from '@/lib/handoff-format';

const state = vi.hoisted(() => ({ sub: '', put: vi.fn() }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => (state.sub ? state : null) }));
vi.mock('@/lib/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage')>()),
  storagePut: state.put,
}));
const start = async (data: Uint8Array, confirm = true) =>
  POST(
    new Request('http://localhost/api/projects/import-handoff', {
      method: 'POST',
      body: Uint8Array.from(data),
      headers: { 'content-type': 'application/zip', 'x-wind-import': confirm ? 'create-copy' : '' },
    }),
  );
const projects = () => db.prepare('SELECT * FROM projects WHERE user_id=?').all(state.sub);
beforeEach(() => {
  state.sub = nanoid();
  vi.stubGlobal('crypto', webcrypto);
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','Test','member',?)",
  ).run(state.sub, state.sub + '@example.invalid', now());
  state.put.mockReset().mockResolvedValue({ url: '/api/serve-file?key=fixture' });
});
afterEach(() => {
  vi.unstubAllGlobals();
});
async function example() {
  const src = await createProject({ userId: state.sub, title: '风' });
  await createAsset({
    projectId: src.id,
    type: 'script',
    name: '剧本',
    data: { title: '风', shots: [{ shotNumber: 1, dialogue: '出发', characters: ['甲'] }] },
  });
  await createAsset({ projectId: src.id, type: 'character', name: '甲', data: {} });
  const rows = await listProjectAssets(src.id);
  return { src, rows, ...(await buildHandoff(src.id, rows, false)) };
}
it('preserves same-name originals and restores dialogue, character and image into new identities', async () => {
  const { src, rows, index } = await example();
  const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'blue' } })
    .webp()
    .toBuffer();
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const file = 'media/' + sha256 + '.webp';
  index.media.push({
    kind: 'storyboard',
    state: 'ready',
    name: '',
    shot: 1,
    bytes: bytes.length,
    sha256,
    file,
  });
  const data = zipSync({ 'project.json': Buffer.from(JSON.stringify(index)), [file]: bytes }, { level: 0 });
  const res = await start(data);
  expect(res.status).toBe(201);
  const body = await res.json();
  const again = await (await start(data)).json();
  expect(new Set([src.id, body.projectId, again.projectId]).size).toBe(3);
  expect(await listProjectAssets(src.id)).toEqual(rows);
  expect(await getOwnedProject(body.projectId, state.sub)).toMatchObject({ title: '风', status: 'draft' });
  const items = await listProjectAssets(body.projectId);
  expect(items.find((r) => r.type === 'storyboard')).toMatchObject({
    persistent_url: '/api/serve-file?key=fixture',
    media_urls: JSON.stringify(['/api/serve-file?key=fixture']),
    shot_number: 1,
  });
  expect(items.find((r) => r.type === 'character')).toMatchObject({ name: '甲', persistent_url: null, media_urls: '[]' });
  const shots = JSON.parse(items.find((r) => r.type === 'script')!.data).shots;
  expect(shots[0]).toMatchObject({ shotNumber: 1, dialogue: '出发', characters: ['甲'] });
  expect(shots[0].shotId).toBeTruthy();
});
it('rejects unexpected contents, anonymous callers and missing confirmation without creating a project', async () => {
  const { zip } = await example();
  expect((await start(zip, false)).status).toBe(415);
  expect((await start(zip.slice(1))).status).toBe(400);
  expect(projects()).toHaveLength(1);
  state.sub = '';
  expect((await start(zip)).status).toBe(401);
  expect(state.put).not.toHaveBeenCalled();
});
it('validates media before persisting even if the archive digest matches', async () => {
  const bytes = Buffer.from('not a real image');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const file = 'media/' + sha256 + '.webp';
  const obj = {
    format: handoffFormat,
    version: 1,
    title: 'Test',
    synopsis: '',
    withheld: 0,
    shots: [],
    media: [{ kind: 'prop', name: 'prop', shot: null, state: 'ready', file, sha256, bytes: bytes.length }],
  };
  expect(
    (await start(zipSync({ 'project.json': Buffer.from(JSON.stringify(obj)), [file]: bytes }, { level: 0 })))
      .status,
  ).toBe(400);
  expect(state.put).not.toHaveBeenCalled();
  expect(projects()).toHaveLength(0);
});
it('rolls back the new project on a failed asset insert', async () => {
  const { zip, rows, src } = await example();
  db.exec(
    "CREATE TEMP TRIGGER stop_asset BEFORE INSERT ON project_assets WHEN NEW.type='character' BEGIN SELECT RAISE(ABORT,'fail'); END;",
  );
  try {
    expect((await start(zip)).status).toBe(503);
    expect(await listProjectAssets(src.id)).toEqual(rows);
    expect(projects()).toHaveLength(1);
  } finally {
    db.exec('DROP TRIGGER stop_asset');
  }
});
it('previews locally and uploads only on explicit creation', async () => {
  const { zip } = await example();
  const network = vi.fn(async () => Response.json({ projectId: 'new' }, { status: 201 }));
  vi.stubGlobal('fetch', network);
  const done = vi.fn();
  const { container } = render(<HandoffImport onCreated={done} />);
  fireEvent.click(screen.getByText('从交接包新建项目'));
  fireEvent.change(container.querySelector('input')!, {
    target: { files: [{ size: zip.length, arrayBuffer: async () => zip.buffer }] },
  });
  const btn = await screen.findByText('导入为新项目');
  expect(network).not.toHaveBeenCalled();
  fireEvent.click(btn);
  await screen.findByText('副本已创建。');
  expect(network).toHaveBeenCalledTimes(1);
  expect(done).toHaveBeenCalledWith('new');
});
