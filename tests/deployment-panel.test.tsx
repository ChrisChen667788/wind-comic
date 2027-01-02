// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { DeploymentPanel } from '@/app/dashboard/health/deployment-panel';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const ok = { state: 'ok' };
const data = {
  driver: 'postgres',
  checks: {
    data: { ...ok, freeBytes: 1024 ** 3 },
    assets: { state: 'denied' },
    temporary: { state: 'noSpace', freeBytes: 0 },
    database: ok,
    ffmpeg: { state: 'fallback' },
    ffprobe: ok,
  },
};
it('主动读取，区分耗尽与写权限。撤权后清除容量和检查入口', async () => {
  const calls = vi
    .fn()
    .mockResolvedValueOnce(Response.json(data))
    .mockResolvedValueOnce(new Response('', { status: 403 }));
  vi.stubGlobal('fetch', calls);
  render(<DeploymentPanel />);
  expect(calls).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('检查本机部署'));
  await screen.findByText(/PostgreSQL · 3 项需要核对/);
  expect(screen.getByText(/可用 1.0 GiB/)).toBeTruthy();
  expect(screen.getByText(/权限不足/)).toBeTruthy();
  expect(screen.getByText(/空间已用尽/)).toBeTruthy();
  fireEvent.click(screen.getByText('重新检查'));
  await screen.findByText(/仅已登录的管理员/);
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText(/GiB/)).toBeNull();
  expect(
    calls.mock.calls.every(
      ([url, opts]) => url === '/api/admin/deployment' && opts.method === 'GET' && opts.cache === 'no-store',
    ),
  ).toBe(true);
});
it('未知状态、无效容量与上游响应不能直接展示', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ ...data, checks: { ...data.checks, assets: { state: 'toString', freeBytes: -2 } } }),
    )
    .mockResolvedValueOnce(new Response('private', { status: 500 }));
  vi.stubGlobal('fetch', fetcher);
  render(<DeploymentPanel />);
  for (let i = 0; i < 2; i++) {
    fireEvent.click(screen.getByText('检查本机部署'));
    await screen.findByText(/未能读取部署/);
    expect(document.body.textContent).not.toMatch(/toString|private|GiB/);
  }
});
