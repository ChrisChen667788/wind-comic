// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { DiagnosticsPanel } from '@/app/dashboard/health/diagnostics-panel';
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('无默认选择，不自动查询；更改选择后撤销旧预览和下载', async () => {
  const request = vi
    .fn()
    .mockResolvedValue(Response.json({ codes: [{ status: 429, count: 2, raw: 'hidden' }], extra: 'hidden' }));
  vi.stubGlobal('fetch', request);
  render(<DiagnosticsPanel />);
  const preview = screen.getByRole('button', { name: '预览诊断包' }) as HTMLButtonElement;
  expect(preview.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/状态码/));
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(preview);
  expect(await screen.findByText('下载 JSON')).toBeTruthy();
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual(['codes']);
  const text = screen.getByLabelText('即将下载的全部内容').textContent!;
  expect(JSON.parse(text)).toEqual({ codes: [{ status: 429, count: 2 }] });
  fireEvent.click(screen.getByLabelText(/运行时/));
  expect(screen.queryByText('下载 JSON')).toBeNull();
  expect(screen.queryByLabelText('即将下载的全部内容')).toBeNull();
});
