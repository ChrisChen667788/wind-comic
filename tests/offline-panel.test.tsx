// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import { OfflinePanel } from '@/app/workflow-studio/offline-panel';
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('不会把旧结果当作新场景输出，不自动运行、不保存', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  render(<OfflinePanel disabled={false} />);
  fireEvent.click(screen.getByText('离线演练 · 五类模拟交付'));
  expect(screen.queryByText('下载模拟记录')).toBeNull();
  fireEvent.click(screen.getByText('运行离线示例'));
  expect(await screen.findByText(/模拟结果 · 9 步/)).toBeTruthy();
  expect(screen.getByText('下载模拟记录')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('演练场景'), { target: { value: 'tourism' } });
  expect(screen.queryByText('下载模拟记录')).toBeNull();
  fireEvent.click(screen.getByText('运行离线示例'));
  expect(await screen.findByText(/虚构地标/)).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
});
