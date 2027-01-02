// @vitest-environment jsdom
import { afterEach, it, vi, expect } from 'vitest';
import { screen, render, cleanup, fireEvent } from '@testing-library/react';
import { ExportSpacePanel } from '@/components/project/export-space-panel';
import { estimateExport } from '@/lib/export-space';
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('手动估算，副本独立计价，切换画幅像素后旧结果失效，无真实写入', async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        budget: estimateExport(10 * 1024 ** 2, 20, 1920 * 1080),
        room: true,
        withCopies: false,
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 409 }));
  vi.stubGlobal('fetch', read);
  render(<ExportSpacePanel projectId="sample" />);
  expect(read).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('估算导出空间'));
  fireEvent.click(screen.getByText('按本片估算'));
  await screen.findByText(/预计够用/);
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByText(/预计空间不足/)).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '2160p' } });
  expect(screen.queryByText(/预计空间不足/)).toBeNull();
  fireEvent.click(screen.getByText('按本片估算'));
  await screen.findByText(/不会自动下载/);
  expect(read.mock.calls.map((args) => args[0])).toEqual([
    '/api/projects/sample/export-space?resolution=1080p',
    '/api/projects/sample/export-space?resolution=2160p',
  ]);
});
