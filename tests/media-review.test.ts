import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { reviewMedia, withReview } from '@/lib/media-review-store';
import { validPlan, type MediaPlan } from '@/lib/media-review';
import { getDbDriver } from '@/lib/db-driver';
import { GET as cron } from '@/app/api/cron/cleanup-media/route';
const day = 86400000;
const now = Date.now();
let root: string;
const driver = getDbDriver();
async function add(value: string) {
  await driver.run('INSERT INTO wc_fake_archive(value) VALUES(?)', [value]);
}
function media(relative: string, age = 40) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'example');
  fs.utimesSync(file, (now - age * day) / 1000, (now - age * day) / 1000);
  return file;
}
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'wc-review-'));
  await driver.run('CREATE TABLE wc_fake_archive(value TEXT)');
  await add('/composed/keep-file.mp4');
  media('composed/keep-file.mp4');
  media('composed/candidate.mp4');
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await driver.run('DROP TABLE IF EXISTS wc_fake_archive');
  fs.rmSync(root, { recursive: true, force: true });
});
const scan = async (time = now) => (await reviewMedia('admin', { action: 'scan' }, root, time)) as MediaPlan;
const confirm = (plan: MediaPlan, who = 'admin', time = now + 1) =>
  reviewMedia(who, { action: 'confirm', token: plan.token, id: plan.items[0].id }, root, time);
it('按类别采用不同保留期。无引用的整目录、链接、隐藏临时文件、非媒体和不明文件名都保留', async () => {
  media('exports/not-referenced.mp4');
  media('media/hold.wav');
  media('media/subpath/take.wav', 10);
  media('composed/recent.mp4', 6);
  media('composed/.wc-export-busy/render.mp4');
  media('composed/笔记.mp4');
  media('composed/log.txt');
  const key = 'b'.repeat(32);
  media('storage/assets/' + key + '.jpg');
  media('storage/assets/' + 'a'.repeat(32) + '.jpg', 19);
  await add('/media/hold.wav?source=' + key.slice(0, 16));
  fs.symlinkSync(root, path.join(root, 'composed', 'loop'));
  fs.linkSync(media('composed/duplicate.mp4'), path.join(root, 'second.mp4'));
  const p = await scan();
  expect(validPlan(p)).toBe(true);
  expect(p.protectedCount).toBe(3);
  expect(p.blocked).toEqual(['exports']);
  expect(p.items).toEqual([expect.objectContaining({ days: 7, lastSeen: null, area: 'composed', bytes: 7 })]);
  expect(JSON.stringify(p)).not.toMatch(/candidate|take\.wav|keep-file|\.jpg|\.mp4|\//);
  expect(await confirm(p)).toEqual({ id: p.items[0].id, until: p.until });
  expect(fs.readFileSync(path.join(root, 'composed/candidate.mp4'), 'utf8')).toBe('example');
  expect(fs.readFileSync(path.join(root, '.media-review', 'review.json'), 'utf8')).not.toMatch(
    /admin|candidate|keep-file/,
  );
});
it('新增跨项目编码引用后撤销整批，重新解除引用后重新计算保留期', async () => {
  const p = await scan();
  await add(encodeURIComponent(encodeURIComponent('/composed/candidate.mp4')));
  await expect(confirm(p)).rejects.toMatchObject({ reason: 'changed' });
  await driver.run('DELETE FROM wc_fake_archive WHERE value<>?', ['/composed/keep-file.mp4']);
  expect((await scan(now + day)).items).toHaveLength(0);
  const later = await scan(now + 8 * day);
  expect(later.items[0].lastSeen).toBe(now + 1);
  expect(later.items[0].eligibleAt).toBe(now + 1 + 7 * day);
  await expect(confirm(p)).rejects.toMatchObject({ reason: 'changed' });
});
it('确认绑定管理员、文件实例与有效期。替换同名字节不继承确认', async () => {
  const p = await scan();
  await expect(confirm(p, 'other')).rejects.toMatchObject({ reason: 'changed' });
  await confirm(p);
  await confirm(p);
  media('composed/candidate.mp4', 50);
  await expect(confirm(p)).rejects.toMatchObject({ reason: 'changed' });
  const p2 = await scan();
  await expect(confirm(p2, 'admin', p2.until)).rejects.toMatchObject({ reason: 'changed' });
});
it('扫描中有写入时不签发确认，重读可见引用', async () => {
  const original = fs.promises.readdir.bind(fs.promises);
  vi.spyOn(fs.promises, 'readdir').mockImplementationOnce(async (...args: any[]) => {
    await add('/composed/candidate.mp4');
    return (original as any)(...args);
  });
  await expect(scan()).rejects.toMatchObject({ reason: 'changed' });
  expect((await scan()).items).toHaveLength(0);
});
it('并发与损坏日志不乐观放行，扫描不会跟随改变的目录', async () => {
  await withReview(root, async () => {
    await expect(scan()).rejects.toMatchObject({ reason: 'busy' });
  });
  const f = path.join(root, '.media-review', 'review.json');
  const other = media('fake-journal.txt');
  fs.unlinkSync(f);
  fs.symlinkSync(other, f);
  await expect(scan()).rejects.toMatchObject({ reason: 'unavailable' });
  expect(fs.readFileSync(other, 'utf8')).toBe('example');
});
it.each([
  ['DB_DRIVER', 'postgres'],
  ['STORAGE_DRIVER', 's3'],
])('不在 %s 误读本地缓存', async (key, value) => {
  vi.stubEnv(key, value);
  await expect(scan()).rejects.toMatchObject({ reason: 'unsupported' });
  expect(fs.existsSync(path.join(root, '.media-review'))).toBe(false);
});
it('定时任务不带 dryRun 不再启动旧删除流程', async () => {
  const auth = crypto.randomUUID();
  vi.stubEnv('CRON_SECRET', auth);
  const response = await cron(
    new Request('http://localhost/api/cron/cleanup-media', { headers: { Authorization: 'Bearer ' + auth } }),
  );
  expect(response.status).toBe(409);
});
