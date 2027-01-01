// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { VideoControl } from '@/components/project/video-control';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function load(shot: number, hasMore: boolean, cancellation: string | null = null) {
  return Response.json({
    paused: false, revision: 2, total: 201, unknown: 1, estimate: 12.34, hasMore,
    rows: [{ id: 'a'.repeat(64), shot_number: shot, status: 'accepted',
      cancellation, updated_at: '2026-02-01T12:00:00Z' }],
  });
}

it.each([401, 403, 404])('clears order details and stops after a denied update (%i)', async (status) => {
  const fetcher = vi.fn().mockResolvedValueOnce(load(73, false))
    .mockResolvedValueOnce(new Response(null, { status })).mockResolvedValueOnce(load(73, false));
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('confirm', () => true);
  render(<VideoControl projectId="project" />);
  fireEvent.click(await screen.findByText('记录已申请取消'));
  await waitFor(() => expect(screen.queryByText(/镜头 73/)).toBeNull());
  expect(document.body.textContent).not.toContain('12.34');
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][1].method).toBe('PATCH');
});

it('stays on the same page after a note and supports going back after the list shrinks', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(load(1, true)).mockResolvedValueOnce(load(201, false))
    .mockResolvedValueOnce(Response.json({ ok: true })).mockResolvedValueOnce(load(201, false, 'requested'))
    .mockResolvedValueOnce(Response.json({ paused: false, rows: [], total: 0, hasMore: false }))
    .mockResolvedValueOnce(load(3, false));
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('confirm', () => true);
  render(<VideoControl projectId="project" />);
  fireEvent.click(await screen.findByText('下一页'));
  await screen.findByText(/镜头 201/);
  fireEvent.click(screen.getByText('记录已申请取消'));
  await screen.findByText(/已请求取消，待确认/);
  expect(fetcher.mock.calls[1][0]).toMatch(/video-control\?page=2$/);
  expect(fetcher.mock.calls[2][0]).toMatch(/video-control$/);
  expect(fetcher.mock.calls[3][0]).toEqual(fetcher.mock.calls[1][0]);
  fireEvent.click(screen.getByText('刷新状态'));
  await screen.findByText(/本页已无记录/);
  fireEvent.click(screen.getByText('上一页'));
  await screen.findByText(/镜头 3/);
  expect(fetcher.mock.calls.filter(([, opts]) => opts.method === 'PATCH')).toHaveLength(1);
});
