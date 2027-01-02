import { afterEach, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { DbUnavailableError, misconfiguredResponse, withMisconfigGuard } from '@/lib/server-misconfig';
const { inspect, mountOf } = require('../scripts/nas-check.cjs');
const temp: string[] = [];
function directory() {
  const current = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-test-'));
  temp.push(current);
  return current;
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const d of temp.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
it('按完整挂载点和最长前缀区分只读文件、同名前缀和转义空格', () => {
  const mounts = [
    '1 2 0:1 / / rw - overlay overlay rw',
    '2 3 0:2 / /app/data rw - ext4 volume rw',
    '3 4 0:3 / /app/data/qfmj.db ro - ext4 volume rw',
    '4 5 0:4 / /app/share\\040folder rw - ext4 volume ro',
  ].join('\n');
  expect(mountOf(mounts, '/app/data/qfmj.db').readOnly).toBe(true);
  expect(mountOf(mounts, '/app/data/qfmj.db-wal').readOnly).toBe(false);
  expect(mountOf(mounts, '/app/data2/file').point).toBe('/');
  expect(mountOf(mounts, '/app/share folder/x').readOnly).toBe(true);
});
it('缺少配置且数据卷只读，列出两项，不创建目录或读取库内容', () => {
  const data = directory();
  const mounts = '2 3 0:2 / ' + data + ' ro - ext4 volume rw';
  const result = inspect({ env: {}, data, mounts, container: true });
  expect(result.issues).toEqual(['auth_missing', 'mount_readonly']);
  expect(fs.readdirSync(data)).toEqual([]);
  expect(JSON.stringify(result)).not.toContain(data);
});
it('权限不足时区分属主映射，正常允许不同属主；PG 实例不误查 SQLite 文件', () => {
  const data = directory();
  fs.mkdirSync(path.join(data, 'qfmj.db'));
  const params = {
    data,
    env: { DB_DRIVER: 'pg' },
    uid: fs.statSync(data).uid + 1,
    mounts: '',
    container: true,
  };
  expect(inspect(params).issues).toEqual(['auth_missing', 'pg_missing', 'mount_unverified']);
  const denied = vi.spyOn(fs, 'accessSync').mockImplementation(() => {
    throw Object.assign(new Error('private'), { code: 'EACCES' });
  });
  expect(inspect(params).issues).toContain('owner');
  expect(inspect({ ...params, uid: fs.statSync(data).uid }).issues).toContain('denied');
  denied.mockRestore();
  expect(inspect({ ...params, env: {} }).issues).toContain('wrong_type');
});
it('独立诊断命令从没有数据库和服务的副本运行，不打印环境值，也不创建数据目录', () => {
  const root = directory();
  fs.mkdirSync(path.join(root, 'scripts'));
  const tool = path.join(root, 'scripts', 'nas-check.cjs');
  fs.copyFileSync('scripts/nas-check.cjs', tool);
  const result = spawnSync(process.execPath, [tool, 'busy'], {
    env: { DB_DRIVER: 'sqlite', DATABASE_URL: 'private-value' },
    cwd: root,
    encoding: 'utf8',
  });
  expect(result.status).toBe(1);
  expect(result.stdout).toMatch(/auth_missing/);
  expect(result.stdout).toContain('data_missing');
  expect(result.stdout).toContain('busy');
  expect(result.stdout).not.toContain(root);
  expect(result.stdout).not.toContain('private-value');
  expect(fs.existsSync(path.join(root, 'data'))).toBe(false);
});
it('真实 SQLite 写锁与只读写入返回不同提示，无自动重试，已提交数据不变', async () => {
  const dbfile = path.join(directory(), 'sample.db');
  const first = new Database(dbfile);
  first.exec('CREATE TABLE draft (n INTEGER);INSERT INTO draft VALUES (7)');
  const second = new Database(dbfile, { timeout: 0 }),
    readonly = new Database(dbfile, { readonly: true });
  const logs = vi.spyOn(console, 'error').mockImplementation(() => {});
  const write = withMisconfigGuard('auth/login', async (db: Database.Database) => {
    db.exec('DELETE FROM draft');
    return new Response();
  });
  try {
    first.exec('BEGIN IMMEDIATE');
    const lock = await write(second);
    expect(lock.status).toBe(503);
    expect(lock.headers.get('Retry-After')).toBe('5');
    expect(await lock.json()).toMatchObject({ code: 'server_busy', storage: 'busy' });
    first.exec('ROLLBACK');
    const ro = await write(readonly);
    expect(ro.status).toBe(503);
    expect(await ro.json()).toMatchObject({
      code: 'server_misconfigured',
      reason: 'db_unavailable',
      storage: 'readonly',
    });
    expect(second.prepare('SELECT n FROM draft').get()).toEqual({ n: 7 });
    expect(JSON.stringify(logs.mock.calls)).not.toContain(dbfile);
  } finally {
    second.close();
    readonly.close();
    first.close();
  }
});
it.each([
  ['EROFS', 'mount_readonly'],
  ['EACCES', 'denied'],
  ['SQLITE_BUSY_SNAPSHOT', 'busy'],
  ['SQLITE_LOCKED', 'busy'],
  ['SQLITE_FULL', 'storage_full'],
])('已标注的启动故障 %s', async (code, storage) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const response = misconfiguredResponse(new DbUnavailableError(code, 'private-path'), 'auth/login')!;
  expect(response.status).toBe(503);
  const body = await response.json();
  expect(body.storage).toBe(storage);
  expect(body.message).not.toContain('private-path');
  expect(misconfiguredResponse({ code: 'EACCES' }, 'auth/login')).toBeNull();
  expect(misconfiguredResponse({ code: 'SQLITE_CONSTRAINT' }, 'auth/login')).toBeNull();
});
