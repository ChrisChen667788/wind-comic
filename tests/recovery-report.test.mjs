import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { createSnapshot } from '../scripts/backup-snapshot.mjs';
import { recoveryReport, recoveryPage } from '../scripts/recovery-report.mjs';
import { runFfmpeg } from '../lib/ffmpeg-bin.ts';
const req = createRequire(import.meta.url);
let base, source, out, db;
beforeEach(() => {
  vi.stubEnv('STORAGE_DRIVER', 'local');
  vi.stubEnv('DB_DRIVER', 'sqlite');
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'wc-recovery-test-'));
  source = path.join(base, 'data');
  out = path.join(base, 'receipts');
  fs.mkdirSync(out);
  execFileSync(
    process.execPath,
    ['--import', req.resolve('tsx'), '-e', 'require(process.argv[1]).db.close()', path.resolve('lib/db.ts')],
    { cwd: base, env: { PATH: process.env.PATH, SEED_DEMO_USER: '0' } },
  );
  db = new Database(path.join(source, 'qfmj.db'));
  db.exec(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES('u','user@example.invalid','test-account','test','admin','before');INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES('p','u','private-project','draft','before','before');INSERT INTO pipeline_jobs(id,user_id,project_id,state,created_at,updated_at) VALUES('q','u','p','queued','before','before')",
  );
  fs.mkdirSync(path.join(source, 'composed'), { recursive: true });
});
afterEach(() => {
  db.close();
  fs.rmSync(base, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const add = (id, url, persistent = null) =>
  db
    .prepare(
      "INSERT INTO project_assets(id,project_id,type,name,media_urls,persistent_url,created_at,updated_at) VALUES(?,'p','final_video','final',?,?,'before','before')",
    )
    .run(id, JSON.stringify([url]), persistent);
// create-pipeline stores edit decisions separately from the playable final.
function addTimeline(urls = []) {
  db.prepare(
    "INSERT INTO project_assets(id,project_id,type,name,data,media_urls,created_at,updated_at) VALUES('t','p','timeline','edit',?,?,'before','before')",
  ).run(
    JSON.stringify({ timeline: [{ shotNumber: 1 }], finalVideoUrl: '/data/composed/edit.mp4' }),
    JSON.stringify(urls),
  );
}
const snap = async () => path.join(out, (await createSnapshot(out, { source })).directory);
it('真实视频与带音轨成片可从隔离副本解码，统计任务、持久地址和旧机路径。CLI 不读线上位置', async () => {
  const key = 'a'.repeat(32);
  const dir = path.join(source, 'storage', 'assets');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(source, 'composed', 'checked.mp4');
  await runFfmpeg([
    '-f',
    'lavfi',
    '-i',
    'color=c=blue:s=160x90:r=5:d=1',
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=16000:cl=mono',
    '-t',
    '1',
    '-c:a',
    'aac',
    '-c:v',
    'libx264',
    file,
  ]);
  fs.copyFileSync(file, path.join(dir, key + '.mp4'));
  add(
    '1',
    '/api/serve-file?path=' +
      encodeURIComponent('/previous/data/composed/checked.mp4') +
      '&sig=private-signature',
  );
  add('2', '/data/composed/checked.mp4', '/api/serve-file?key=' + key);
  addTimeline();
  const folder = await snap();
  fs.writeFileSync(file, 'source has changed');
  const cli = execFileSync(
    process.execPath,
    ['--import', req.resolve('tsx'), path.resolve('scripts/recovery-report.mjs'), folder, out],
    { encoding: 'utf8', env: { PATH: process.env.PATH }, timeout: 55000 },
  );
  const result = JSON.parse(cli);
  const json = fs.readFileSync(path.join(out, result.directory, 'result.json'), 'utf8');
  expect(json).not.toMatch(/signature|\.mp4|private-project|@|test-account|previous/);
  const report = JSON.parse(json);
  expect(report).toMatchObject({ matched: true, verdict: 'local_verified', devicePlayback: 'unverified' });
  expect(report.after).toEqual(report.before);
  expect(report.after).toMatchObject({
    jobs: 1,
    projects: 1,
    assets: 3,
    unknown: 0,
    local: 3,
    decoded: 2,
    finals: 2,
    failed: 0,
  });
  expect(fs.readFileSync(file, 'utf8')).toBe('source has changed');
}, 75000);
it('远端、签名、未识别格式不触发网络请求，不能当成本地验收通过', async () => {
  add('1', 'https://example.invalid/hidden.mp4?sig=private');
  add('2', 'blob:unavailable');
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const report = await recoveryReport(await snap());
  expect(report.verdict).toBe('incomplete');
  expect(report.before).toMatchObject({ external: 1, unknown: 1, decoded: 0 });
  expect(fetch).not.toHaveBeenCalled();
  expect(recoveryPage(report)).toContain('设备试播未验证');
  expect(recoveryPage(report)).not.toContain('example.invalid');
}, 40000);
it('源机绝对路径只能映射到备份目录，拒绝目录跳转；缺件、损坏片和空文件均失败', async () => {
  fs.writeFileSync(path.join(source, 'composed', 'broken.mp4'), 'broken');
  fs.writeFileSync(path.join(source, 'composed', 'empty.mp4'), '');
  add('1', '/old/data/composed/broken.mp4');
  add('2', '/old/data/composed/empty.mp4');
  add('3', '/old/data/composed/not-found.mp4');
  add('4', '/old/data/composed/../qfmj.db');
  const report = await recoveryReport(await snap());
  expect(report.dbVerified).toBe(true);
  expect(report.verdict).toBe('failed');
  expect(report.after).toMatchObject({ missing: 3, failed: 1, decoded: 0 });
}, 40000);
it('没有成片时如实报告待验', async () => {
  const report = await recoveryReport(await snap());
  expect(report.verdict).toBe('incomplete');
  expect(report.before.finals).toBe(0);
}, 40000);

it('仅有剪辑时间线时保留素材计数，不能替代成片验收', async () => {
  addTimeline();
  const report = await recoveryReport(await snap());
  expect(report.verdict).toBe('incomplete');
  expect(report.after).toMatchObject({ assets: 1, references: 0, finals: 0, unknown: 0, decoded: 0 });
}, 40000);
it('时间线显式关联的旧版视频仍需解码，损坏时不能通过', async () => {
  fs.writeFileSync(path.join(source, 'composed', 'broken.mp4'), 'broken');
  addTimeline(['/data/composed/broken.mp4']);
  const report = await recoveryReport(await snap());
  expect(report.verdict).toBe('failed');
  expect(report.after).toMatchObject({ assets: 1, references: 1, finals: 1, failed: 1 });
}, 40000);

it('缺少链接的成片仍须待核对，不能套用时间线规则', async () => {
  add('f', '/data/composed/missing.mp4');
  db.prepare("UPDATE project_assets SET media_urls='[]' WHERE id='f'").run();
  const report = await recoveryReport(await snap());
  expect(report.verdict).toBe('incomplete');
  expect(report.after).toMatchObject({ assets: 1, references: 1, finals: 1, unknown: 1, decoded: 0 });
}, 40000);
