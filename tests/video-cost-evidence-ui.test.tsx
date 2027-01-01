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

const transfer = {
  assetId: 'record', shot: 201, step: 'fetch_failed', version: 'rev', at: proof.updated_at,
  canRetry: true, cost: { source: 'receipt', cny: 45.67 },
};

it.each(['核对后解除暂停', '只重取原视频'])(
  'clears transfers and billing together on access denial via %s without a follow-up read',
  async (action) => {
    const call = vi.fn()
      .mockResolvedValueOnce(Response.json({ receipts: [proof], transfers: [transfer] }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockImplementation(() => new Promise(() => {}));
    vi.stubGlobal('fetch', call);
    vi.stubGlobal('confirm', () => true);
    render(<VideoReceiptsPanel projectId="one" />);
    const button = await screen.findByRole('button', { name: action });
    expect(document.body.textContent).toContain('45.67');
    fireEvent.click(button);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(document.body.textContent).not.toContain('45.67');
    expect(document.body.textContent).not.toContain('12.34');
    expect(screen.queryByRole('button', { name: '只重取原视频' })).toBeNull();
    expect(screen.getByRole('alert').textContent).toMatch(/权限/);
  },
);

it('keeps the selected transfer page on retrieval and starts from page one in another project', async () => {
  const call = vi.fn()
    .mockResolvedValueOnce(Response.json({ receipts: [], transfers: [{ ...transfer, shot: 1, canRetry: false }], moreTransfers: true }))
    .mockResolvedValueOnce(Response.json({ receipts: [], transfers: [transfer] }))
    .mockResolvedValueOnce(Response.json({ step: 'saved' }))
    .mockResolvedValueOnce(Response.json({ receipts: [], transfers: [{ ...transfer, canRetry: false, step: 'saved' }] }))
    .mockResolvedValueOnce(Response.json({ receipts: [], transfers: [] }));
  vi.stubGlobal('fetch', call);
  const view = render(<VideoReceiptsPanel projectId="one" />);
  fireEvent.click(await screen.findByRole('button', { name: '下一页转存' }));
  fireEvent.click(await screen.findByRole('button', { name: '只重取原视频' }));
  await waitFor(() => expect(call).toHaveBeenCalledTimes(4));
  expect(screen.getByRole('button', { name: '上一页转存' })).toBeTruthy();
  expect(document.body.textContent).toContain('201');
  expect(call.mock.calls.map(([url]) => url)).toEqual([
    '/api/projects/one/video-receipts', '/api/projects/one/video-receipts?transferPage=2',
    '/api/projects/one/video-receipts', '/api/projects/one/video-receipts?transferPage=2',
  ]);
  expect(JSON.parse(call.mock.calls[2][1].body)).toEqual({ action: 'retrieve', assetId: 'record', version: 'rev' });
  view.rerender(<VideoReceiptsPanel projectId="two" />);
  await screen.findByText('尚无受理记录。');
  expect(document.body.textContent).not.toContain('45.67');
  expect(call.mock.calls[4][0]).toBe('/api/projects/two/video-receipts');
});

it('never restores a prior project while its late response is pending', async () => {
  let finish!: (response: Response) => void;
  const call = vi.fn()
    .mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }))
    .mockResolvedValueOnce(Response.json({ receipts: [], transfers: [] }));
  vi.stubGlobal('fetch', call);
  const view = render(<VideoReceiptsPanel projectId="one" />);
  view.rerender(<VideoReceiptsPanel projectId="two" />);
  finish(Response.json({ receipts: [proof], transfers: [transfer] }));
  await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
  await screen.findByText('尚无受理记录。');
  expect(document.body.textContent).not.toContain('45.67');
  expect(document.body.textContent).not.toContain(proof.receipt_digest);
});
