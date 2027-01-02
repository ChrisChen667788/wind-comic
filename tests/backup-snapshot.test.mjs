import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { createSnapshot, verifySnapshot } from '../scripts/backup-snapshot.mjs';
let temp, data, parent, source, clip, db;
const make = (between) => createSnapshot(parent, { source: data, between });
beforeEach(() => {
  vi.stubEnv('DB_DRIVER', 'sqlite');
  vi.stubEnv('STORAGE_DRIVER', 'local');
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'wc-test-snap-'));
  data = path.join(temp, 'data');
  parent = path.join(temp, 'copies');
  fs.mkdirSync(parent);
  fs.mkdirSync(data);
  fs.mkdirSync(path.join(data, 'media'));
  fs.mkdirSync(path.join(data, '.provider-settings'));
  fs.writeFileSync(path.join(data, '.provider-settings', 'private'), 'not-copied');
  fs.writeFileSync(path.join(data, '.env'), 'not-copied');
  clip = path.join(data, 'media', 'temporary-user-name.mp4');
  fs.writeFileSync(clip, 'first');
  source = path.join(data, 'qfmj.db');
  db = new Database(source);
  db.pragma('journal_mode = WAL');
  db.exec(
    "CREATE TABLE users(id TEXT);CREATE TABLE projects(id TEXT);CREATE TABLE project_assets(name TEXT);INSERT INTO projects VALUES('project-1');INSERT INTO project_assets VALUES('temporary-user-name.mp4')",
  );
});
afterEach(() => {
  db.close();
  fs.rmSync(temp, { recursive: true, force: true });
  vi.unstubAllEnvs();
});
it('WAL 写入时重试不稳定媒体，隔离库、清单和媒体字节对应同一轮', async () => {
  const result = await make((n) => {
    if (n === 0) {
      fs.writeFileSync(clip, 'second');
      db.exec("INSERT INTO users VALUES ('committed')");
    }
  });
  expect(result.retries).toBe(1);
  expect(result.count).toBe(1);
  const snap = path.join(parent, result.directory);
  expect(fs.readdirSync(parent)).toEqual([result.directory]);
  expect(fs.readdirSync(snap).sort()).toEqual([
    'manifest.json',
    'manifest.sha256',
    'media',
    'qfmj.db',
    'report.html',
  ]);
  expect(fs.statSync(snap).mode & 0o077).toBe(0);
  const html = fs.readFileSync(path.join(snap, 'report.html'), 'utf8');
  expect(html).not.toMatch(/temporary-user|not-copied|committed|<script|https?:\/\//i);
  db.exec("INSERT INTO users VALUES ('later')");
  fs.writeFileSync(clip, 'later');
  const staged = await verifySnapshot(snap, parent);
  const root = path.join(parent, staged.directory);
  const copy = new Database(path.join(root, 'qfmj.db'), { readonly: true, fileMustExist: true });
  try {
    expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(copy.prepare('SELECT * FROM users').all()).toEqual([{ id: 'committed' }]);
    const asset = copy.prepare('SELECT name FROM project_assets').get();
    expect(fs.readFileSync(path.join(root, 'media', asset.name), 'utf8')).toBe('second');
  } finally {
    copy.close();
  }
  expect(fs.readFileSync(clip, 'utf8')).toBe('later');
  expect(db.prepare('SELECT count(*) AS n FROM users').get().n).toBe(2);
});
it('连续新增文件时不发布混合快照，不把临时备份当成成品', async () => {
  await expect(
    make((n) => fs.writeFileSync(path.join(data, 'media', 'extra-' + n + '.jpg'), 'changed')),
  ).rejects.toThrow('changed');
  expect(fs.readdirSync(parent)).toEqual([]);
});
it('素材和清单受损或目录出现链接时拒绝展开，不碰上一份恢复结果', async () => {
  const receipt = await make();
  const snap = path.join(parent, receipt.directory);
  const staged = await verifySnapshot(snap, parent);
  const old = path.join(parent, staged.directory, 'media', path.basename(clip));
  const file = path.join(snap, 'media', path.basename(clip));
  fs.writeFileSync(file, 'tampered');
  await expect(verifySnapshot(snap, parent)).rejects.toThrow('checksum');
  fs.unlinkSync(file);
  fs.symlinkSync(clip, file);
  await expect(verifySnapshot(snap, parent)).rejects.toThrow('file');
  fs.writeFileSync(path.join(snap, 'manifest.json'), '{}');
  await expect(verifySnapshot(snap)).rejects.toThrow('checksum');
  expect(fs.readFileSync(old, 'utf8')).toBe('first');
  expect(fs.readdirSync(parent)).toHaveLength(2);
});
it('即使清单摘要同步变化，也拒绝越界项目', async () => {
  const snap = path.join(parent, (await make()).directory);
  const index = path.join(snap, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(index, 'utf8'));
  manifest.files[1].name = 'media/../../other';
  const body = JSON.stringify(manifest);
  fs.writeFileSync(index, body);
  fs.writeFileSync(path.join(snap, 'manifest.sha256'), createHash('sha256').update(body).digest('hex'));
  await expect(verifySnapshot(snap, parent)).rejects.toThrow();
  expect(fs.readdirSync(parent)).toHaveLength(1);
});
it('不写仓库、数据目录或正在备份的目录，远程部署不回落到本地', async () => {
  await expect(createSnapshot(process.cwd(), { source: data })).rejects.toThrow('destination');
  await expect(createSnapshot(data, { source: data })).rejects.toThrow('destination');
  vi.stubEnv('STORAGE_DRIVER', 's3');
  await expect(make()).rejects.toThrow('external');
  expect(fs.readdirSync(parent)).toEqual([]);
});
it('实际运行 CLI，不回显私有路径。拒绝跟随外部链接', async () => {
  const cli = path.resolve('scripts/backup-snapshot.mjs');
  const execute = () =>
    spawnSync(process.execPath, [cli, 'create', parent], {
      cwd: temp,
      env: { PATH: process.env.PATH, DB_DRIVER: 'sqlite' },
      encoding: 'utf8',
    });
  const ok = execute();
  expect(ok.status).toBe(0);
  expect(JSON.parse(ok.stdout).count).toBe(1);
  expect(ok.stdout).not.toContain(temp);
  fs.symlinkSync(source, path.join(data, 'media', 'linked'));
  const failed = execute();
  expect(failed.status).toBe(1);
  expect(failed.stderr).not.toContain(temp);
  expect(fs.readdirSync(parent)).toHaveLength(1);
});
