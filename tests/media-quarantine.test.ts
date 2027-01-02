import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { getDbDriver } from '@/lib/db-driver';
import { mediaIsHeld, reviewMedia } from '@/lib/media-review-store';
import type { MediaPlan } from '@/lib/media-review';
import { GET } from '@/app/api/serve-file/route';
import { serveFilePathUrl } from '@/lib/serve-file-sign';
import { runFfmpeg } from '@/lib/ffmpeg-bin';
import { probeMediaFull } from '@/lib/film-health';
vi.mock('@/lib/auth-guard', () => ({ requireUser: vi.fn(async () => ({ ok: true, userId: 'fixture' })) }));
const db = getDbDriver(),
  day = 86400000;
let work: string, root: string, file: string, now: number;
function old(f: string) {
  fs.utimesSync(f, (now - 20 * day) / 1000, (now - 20 * day) / 1000);
}
beforeEach(async () => {
  now = Date.now();
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'wc-quarantine-'));
  root = path.join(work, 'data');
  file = path.join(root, 'composed', 'review-take.mp4');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'original');
  old(file);
  fs.writeFileSync(path.join(root, 'composed', 'retained-clip.mp4'), 'protected');
  await db.run('CREATE TABLE media_quarantine_fixtures(value TEXT)');
  await db.run('INSERT INTO media_quarantine_fixtures(value) VALUES(?)', ['/composed/retained-clip.mp4']);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db.run('DROP TABLE IF EXISTS media_quarantine_fixtures');
  fs.rmSync(work, { force: true, recursive: true });
});
const scan = async () => (await reviewMedia('admin', { action: 'scan' }, root, now)) as MediaPlan;
const change = async (p: MediaPlan, action: 'confirm' | 'hold' | 'restore', time = now) =>
  (await reviewMedia(
    'admin',
    { action, id: action === 'restore' ? p.held[0].id : p.items[0].id, token: p.token },
    root,
    time,
  )) as MediaPlan;
async function hold() {
  const p = await scan();
  await change(p, 'confirm');
  return change(p, 'hold');
}
it('真实视频在隔离期间暂停签名链接，恢复后相同链接支持范围请求与完整解码', async () => {
  fs.unlinkSync(file);
  await runFfmpeg(['-f', 'lavfi', '-i', 'color=c=orange:s=160x90:r=5:d=1', '-an', '-c:v', 'libx264', file]);
  old(file);
  const bytes = fs.readFileSync(file);
  const url = new URL(serveFilePathUrl(file), 'http://localhost');
  const play = (part = false) => GET(new NextRequest(url, { headers: part ? { range: 'bytes=0-31' } : {} }));
  vi.spyOn(process, 'cwd').mockReturnValue(work);
  const before = await play();
  expect(before.status).toBe(200);
  expect(Buffer.from(await before.arrayBuffer())).toEqual(bytes);
  const marked = await hold();
  expect(marked.held).toHaveLength(1);
  expect(marked.items).toHaveLength(0);
  const unavailable = await play(true);
  expect(unavailable.status).toBe(404);
  expect(unavailable.headers.get('cache-control')).toContain('no-store');
  expect(fs.readFileSync(file)).toEqual(bytes);
  const restored = await change(await scan(), 'restore');
  expect(restored.held).toHaveLength(0);
  const part = await play(true);
  expect(part.status).toBe(206);
  expect(Buffer.from(await part.arrayBuffer())).toEqual(bytes.subarray(0, 32));
  const downloaded = path.join(work, 'downloaded.mp4');
  fs.writeFileSync(downloaded, Buffer.from(await (await play()).arrayBuffer()));
  expect(fs.readFileSync(downloaded)).toEqual(bytes);
  vi.restoreAllMocks();
  expect((await probeMediaFull(downloaded))?.height).toBe(90);
  await runFfmpeg(['-v', 'error', '-xerror', '-i', downloaded, '-f', 'null', '-']);
}, 45000);
it('未勾选、过期和重复提交都不会更改原件，7 天后自动可用', async () => {
  const p = await scan();
  await expect(change(p, 'hold')).rejects.toMatchObject({ reason: 'changed' });
  await change(p, 'confirm');
  const after = await change(p, 'hold');
  await expect(change(p, 'hold')).rejects.toMatchObject({ reason: 'changed' });
  expect(after.held[0].releaseAt).toBe(now + 7 * day);
  expect(await mediaIsHeld(file, root, now + 7 * day - 1)).toBe(true);
  expect(await mediaIsHeld(file, root, now + 7 * day)).toBe(false);
  await expect(change(after, 'restore', now + 7 * day)).rejects.toMatchObject({ reason: 'changed' });
  expect(fs.readFileSync(file, 'utf8')).toBe('original');
});
it('确认后新增引用，已选内容也不能隔离', async () => {
  const p = await scan();
  await change(p, 'confirm');
  await db.run('INSERT INTO media_quarantine_fixtures(value) VALUES(?)', [encodeURIComponent(file)]);
  await expect(change(p, 'hold')).rejects.toMatchObject({ reason: 'changed' });
  expect(await mediaIsHeld(file, root)).toBe(false);
});
it('隔离后有其他项目重新引用时保障共享播放，重新扫描解除标记', async () => {
  await hold();
  expect(await mediaIsHeld(file, root)).toBe(true);
  await db.run('INSERT INTO media_quarantine_fixtures(value) VALUES(?)', [
    encodeURIComponent(encodeURIComponent(file)),
  ]);
  expect(await mediaIsHeld(file, root)).toBe(false);
  const p = await scan();
  expect(p.held).toEqual([]);
  expect(p.protectedCount).toBe(2);
});
it('同名替换、日志损坏不影响原有访问，旧恢复令牌不能写回文件', async () => {
  const p = await hold();
  fs.writeFileSync(file, 'other file');
  expect(await mediaIsHeld(file, root)).toBe(false);
  await expect(change(p, 'restore')).rejects.toMatchObject({ reason: 'changed' });
  fs.writeFileSync(path.join(root, '.media-review', 'review.json'), '{');
  expect(await mediaIsHeld(file, root)).toBe(false);
  expect(fs.readFileSync(file, 'utf8')).toBe('other file');
});
