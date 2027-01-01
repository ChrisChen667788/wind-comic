// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { VideoReceiptsPanel } from '@/components/project/video-receipts-panel';

const proof = {
  id: 'a'.repeat(64),
  shot_number: 2,
  provider: 'fixture-video',
  submitted_at: '2026-11-20T10:00:00.000Z',
  updated_at: '2026-11-20T10:01:00.000Z',
  receipt_digest: 'b'.repeat(64),
  status: 'uncertain',
  reviewable: true,
  cost: { source: 'receipt', cny: 12.34 },
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([401, 403, 404])('clears stale costs and receipt details on review denial %i', async (status) => {
  const call = vi.fn()
    .mockResolvedValueOnce(Response.json({ receipts: [proof] }))
    .mockResolvedValueOnce(Response.json({ detail: 'not-for-display' }, { status }))
    .mockResolvedValueOnce(Response.json({ receipts: [] }));
  vi.stubGlobal('fetch', call);
  vi.stubGlobal('confirm', () => true);
  render(<VideoReceiptsPanel projectId="example" />);
  const review = await screen.findByRole('button', { name: '核对后解除暂停' });
  expect(document.body.textContent).toContain('12.34');
  expect(document.body.textContent).toContain(proof.receipt_digest);
  fireEvent.click(review);
  await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
  expect(call.mock.calls[1][1].method).toBe('PATCH');
  await waitFor(() => expect(screen.getByRole('button', { name: '刷新回执' }).hasAttribute('disabled')).toBe(false));
  expect(document.body.textContent).not.toContain('12.34');
  expect(document.body.textContent).not.toContain(proof.receipt_digest);
  expect(document.body.textContent).not.toContain('not-for-display');
  expect(screen.queryByText('核对后解除暂停')).toBeNull();
  expect(screen.queryByText('本页视频费用')).toBeNull();
  expect(screen.getByText(/登录.*权限/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '刷新回执' }));
  await screen.findByText('尚无受理记录。');
  expect(call).toHaveBeenCalledTimes(3);
  expect(call.mock.calls.filter(([, init]) => init.method === 'PATCH')).toHaveLength(1);
});

it('keeps a version conflict distinct from losing project access', async () => {
  const call = vi.fn()
    .mockResolvedValueOnce(Response.json({ receipts: [proof] }))
    .mockResolvedValueOnce(new Response(null, { status: 409 }));
  vi.stubGlobal('fetch', call);
  vi.stubGlobal('confirm', () => true);
  render(<VideoReceiptsPanel projectId="example" />);
  fireEvent.click(await screen.findByRole('button', { name: '核对后解除暂停' }));
  await screen.findByText(/状态变化/);
  expect(screen.queryByText(/登录.*权限/)).toBeNull();
  expect(call).toHaveBeenCalledTimes(2);
});
