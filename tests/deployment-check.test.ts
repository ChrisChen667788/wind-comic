import { afterEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { NextResponse } from 'next/server';
import { checkDeployment, inspectFolder } from '@/lib/deployment-check';
import { getDbDriver } from '@/lib/db-driver';
import { GET } from '@/app/api/admin/deployment/route';

const grant = vi.hoisted(() => vi.fn());
vi.mock('@/lib/operator-access', () => ({ requireAdmin: grant }));
const request = () => new Request('http://localhost/api/admin/deployment');
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  grant.mockReset();
});
it('读实际 SQLite，尚未创建素材目录时保持原样，不写占位文件', async () => {
  const data = fs.mkdtempSync(path.join(tmpdir(), 'wc-deploy-'));
  const assets = path.join(data, 'storage', 'assets');
  try {
    const db = getDbDriver();
    const checks = await checkDeployment(db, { data, assets, temporary: data });
    expect(checks.driver).toBe('sqlite');
    expect(checks.checks.database.state).toBe('ok');
    expect(checks.checks.data.freeBytes).toBeGreaterThan(0);
    expect(checks.checks.assets).toEqual({ state: 'absent' });
    expect(fs.readdirSync(data)).toEqual([]);
    fs.writeFileSync(path.join(data, 'storage'), '');
    expect((await checkDeployment(db, { data, assets, temporary: data })).checks.assets.state).toBe(
      'wrongType',
    );
    expect(JSON.stringify(checks)).not.toContain(data);
  } finally {
    fs.rmSync(data, { recursive: true, force: true });
  }
});
it('只读目录没有写入探测，路径不出现在检查结果中', async () => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return;
  const data = fs.mkdtempSync(path.join(tmpdir(), 'wc-read-only-'));
  try {
    fs.chmodSync(data, 0o500);
    expect(await inspectFolder(data)).toEqual({ state: 'denied' });
    expect(fs.readdirSync(data)).toEqual([]);
  } finally {
    fs.chmodSync(data, 0o700);
    fs.rmdirSync(data);
  }
});
it('不在日志或报告中回显失效的工具路径、数据库错误或驱动配置', async () => {
  const marker = 'do-not-return-private-marker';
  vi.stubEnv('FFMPEG_PATH', path.join(tmpdir(), marker, 'missing'));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const db = getDbDriver();
  const failed = vi.spyOn(db, 'get').mockRejectedValueOnce(new Error(marker));
  const report = await checkDeployment(db);
  expect(failed).toHaveBeenCalledWith('SELECT 1 AS ready');
  expect(report.checks.database.state).toBe('unreachable');
  expect(['fallback', 'missing']).toContain(report.checks.ffmpeg.state);
  vi.stubEnv('DB_DRIVER', marker);
  const misconfigured = await checkDeployment(db);
  expect(misconfigured.checks.database.state).toBe('driverMismatch');
  expect(JSON.stringify([report, misconfigured, warn.mock.calls])).not.toContain(marker);
});
it.each([401, 403])('非管理员不返回部署细节 %i', async (status) => {
  grant.mockResolvedValueOnce(NextResponse.json({ error: 'denied' }, { status }));
  const res = await GET(request());
  expect(res.status).toBe(status);
  expect(res.headers.get('cache-control')).toContain('no-store');
  expect(await res.json()).toEqual({ error: 'denied' });
});
it('管理员的结果只有固定项，校验服务故障不泄露异常栈', async () => {
  grant.mockResolvedValueOnce({ userId: 'fixture' }).mockRejectedValueOnce(new Error('private'));
  const res = await GET(request());
  expect(res.headers.get('cache-control')).toContain('no-store');
  const data = await res.json();
  expect(Object.keys(data.checks).sort()).toEqual([
    'assets',
    'data',
    'database',
    'ffmpeg',
    'ffprobe',
    'temporary',
  ]);
  expect(JSON.stringify(data)).not.toContain('/');
  const failed = await GET(request());
  expect(failed.status).toBe(503);
  expect(await failed.json()).toEqual({ error: 'check_unavailable' });
});
