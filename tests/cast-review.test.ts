import { it, expect, vi, beforeEach } from 'vitest';
import { nanoid } from 'nanoid';
import { NextRequest } from 'next/server';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { db, now } from '@/lib/db';
import { serveFilePathUrl } from '@/lib/serve-file-sign';
import { createAsset, getAsset, updateAsset } from '@/lib/repos/asset-repo';
import { loadReviewExclusions, referenceExclusions, type CastFrame } from '@/lib/repos/cast-review';
import { GET, PATCH } from '@/app/api/projects/[id]/cast-review/route';
import { POST as retry } from '@/app/api/projects/[id]/cameo-retry-storyboard/route';
const { actor, redo } = vi.hoisted(() => ({
  actor: { sub: 'editor-review' },
  redo: vi.fn(async (_: unknown) => ({ cameoScore: 92, cameoRetried: false })),
}));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => actor }));
vi.mock('@/services/hybrid-orchestrator', () => ({
  HybridOrchestrator: class {
    cameoRetrySingleShot = redo;
  },
}));
beforeEach(() => {
  actor.sub = 'editor-review';
  redo.mockClear();
});
async function setup() {
  const projectId = nanoid(),
    ctx = { params: Promise.resolve({ id: projectId }) };
  db.prepare(
    "INSERT OR IGNORE INTO users(id,email,password_hash,name,role,created_at) VALUES('editor-review','review@example.invalid','','Test','member',?)",
  ).run(now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,'editor-review','Test','active',?,?)",
  ).run(projectId, now(), now());
  const shots = [['叶', '桥'], ['桥'], ['叶']].map((characters, i) => ({
    shotNumber: i + 1,
    characters,
    dialogue: 'private script text',
  }));
  await createAsset({ projectId, type: 'script', name: '剧本', data: { shots } });
  await createAsset({
    projectId,
    type: 'character',
    name: '叶',
    mediaUrls: ['https://example.invalid/sheet.png'],
  });
  const board = async (n: number, url: string) =>
    createAsset({
      projectId,
      type: 'storyboard',
      name: 'Test',
      shotNumber: n,
      mediaUrls: [url],
      data: { fromCandidate: 'picked', prompt: 'private prompt' },
    });
  const images = [
    'https://example.invalid/first.png',
    'https://example.invalid/second.png',
    'https://example.invalid/third.png',
  ];
  const rows = [];
  for (const [i, url] of images.entries()) rows.push(await board(i + 1, url));
  const request = (suffix = '') =>
    new NextRequest('http://localhost/api/projects/' + projectId + '/cast-review' + suffix);
  const frames = async () => (await (await GET(request(), ctx)).json()).frames as CastFrame[];
  const save = (frame: CastFrame, name: string, face: unknown, costume: boolean) =>
    PATCH(
      new NextRequest(request().url, {
        method: 'PATCH',
        body: JSON.stringify({ name, id: frame.id, revision: frame.revision, face, costume }),
      }),
      ctx,
    );
  return { projectId, request, frames, rows, images, save, ctx, board };
}
it('denied rows never enter the next automatic reference chain. Every flagged character must be cleared', async () => {
  const { projectId, frames, images, save, ctx, request, rows } = await setup();
  const [first] = await frames();
  expect(JSON.stringify(first)).not.toMatch(/example|https|private/);
  expect((await save(first, 'unknown', true, false)).status).toBe(400);
  expect((await save(first, '叶', 'false', false)).status).toBe(400);
  expect((await save(first, '叶', true, false)).status).toBe(200);
  expect((await save(first, '叶', false, false)).status).toBe(409);
  expect((await save((await frames())[0], '桥', false, true)).status).toBe(200);
  const excluded = await loadReviewExclusions(projectId);
  expect(excluded.allowsShot(1)).toBe(false);
  expect(images.filter(excluded.allows)).toEqual(images.slice(1));
  expect(referenceExclusions([], true).allowsShot(1)).toBe(false);
  const res = await retry(
    new NextRequest(request().url, { method: 'POST', body: JSON.stringify({ shotNumbers: [3] }) }),
    ctx,
  );
  expect(res.status).toBe(200);
  expect(redo).toHaveBeenCalledWith(expect.objectContaining({ sameCharacterRecentShots: [images[1]] }));
  expect((await save((await frames())[0], '叶', false, false)).status).toBe(200);
  expect((await loadReviewExclusions(projectId)).allows(images[0])).toBe(false);
  expect((await save((await frames())[0], '桥', false, false)).status).toBe(200);
  expect((await loadReviewExclusions(projectId)).allows(images[0])).toBe(true);
  expect((await getAsset(rows[0].id))?.data).toBe(rows[0].data);
});
it('rejects other accounts, stale picks and in-place replacements. New candidates get a fresh review', async () => {
  const { frames, rows, request, ctx, save, board } = await setup();
  const [first] = await frames();
  actor.sub = 'outsider';
  expect([403, 404]).toContain((await GET(request(), ctx)).status);
  expect([403, 404]).toContain((await save(first, '叶', true, true)).status);
  actor.sub = 'editor-review';
  expect((await save(first, '叶', true, true)).status).toBe(200);
  const [stale] = await frames();
  await updateAsset(rows[0].id, { mediaUrls: ['https://example.invalid/replacement.png'] });
  const [next] = await frames();
  expect(next.flags).toEqual([]);
  expect((await save(stale, '叶', false, false)).status).toBe(409);
  db.prepare("UPDATE project_assets SET created_at='2000-01-01',updated_at='2000-01-01' WHERE id=?").run(
    rows[0].id,
  );
  const fresh = await board(1, 'https://example.invalid/new.png');
  expect((await frames())[0].id).toBe(fresh.id);
  expect((await save(next, '叶', true, true)).status).toBe(409);
});
it('returns bounded thumbnails for local current frames only, no paths or remote pulls', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'drift-'));
  try {
    const { rows, frames, request, ctx } = await setup();
    const fetchFrame = (f: CastFrame) =>
      GET(request('?' + new URLSearchParams({ frame: f.id, revision: f.revision })), ctx);
    const [old] = await frames();
    expect((await fetchFrame(old)).status).toBe(404);
    const file = path.join(dir, 'still.png');
    await sharp({ create: { width: 1600, height: 900, channels: 3, background: '#43af90' } })
      .png()
      .toFile(file);
    await updateAsset(rows[0].id, { mediaUrls: [serveFilePathUrl(file)] });
    expect((await fetchFrame(old)).status).toBe(409);
    const [current] = await frames();
    expect(JSON.stringify(current)).not.toContain(dir);
    const res = await fetchFrame(current);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect((await sharp(Buffer.from(await res.arrayBuffer())).metadata()).width).toBe(1024);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
it('does not reintroduce a rejected image through a duplicate shot or its local copy', async () => {
  const { projectId, frames, rows, images, save, ctx, request } = await setup();
  await updateAsset(rows[1].id, {
    mediaUrls: [images[0]],
    persistentUrl: '/api/serve-file?key=another-copy',
  });
  expect((await save((await frames())[0], '叶', true, false)).status).toBe(200);
  const policy = await loadReviewExclusions(projectId);
  expect(policy.allowsShot(2)).toBe(false);
  expect((await frames())[1]).toMatchObject({ blockedBy: 1, flags: [] });
  expect(policy.allows('/api/serve-file?key=another-copy')).toBe(false);
  await retry(
    new NextRequest(request().url, { method: 'POST', body: JSON.stringify({ shotNumbers: [3] }) }),
    ctx,
  );
  expect(redo).toHaveBeenCalledWith(expect.objectContaining({ sameCharacterRecentShots: [] }));
  expect((await save((await frames())[0], '叶', false, false)).status).toBe(200);
  expect((await loadReviewExclusions(projectId)).allowsShot(2)).toBe(true);
});

it('does not erase a concurrent human verdict when an earlier automatic score returns', async () => {
  const { frames, save, request, ctx, rows } = await setup();
  const [first] = await frames();
  redo.mockImplementationOnce(async () => {
    expect((await save(first, '叶', true, false)).status).toBe(200);
    return { cameoScore: 92, cameoRetried: false };
  });
  const res = await retry(
    new NextRequest(request().url, { method: 'POST', body: JSON.stringify({ shotNumbers: [1] }) }),
    ctx,
  );
  expect((await frames())[0].flags).toEqual([{ name: '叶', face: true, costume: false }]);
  expect((await res.json()).details[0].status).toBe('skipped');
  expect(JSON.parse((await getAsset(rows[0].id))!.data).cameoScore).toBeUndefined();
});
