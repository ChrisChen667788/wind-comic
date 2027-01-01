import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { BrandKit } from '@/lib/brand-kits';
import { LayerBatch } from '@/components/project/layer-batch';

const link = { ref: 'logo', fingerprint: 'local', revision: 1 };
const kit: BrandKit = {
  id: 'kit', revision: 2, ready: true, color: '#123456', brand: '海岸', client: '客户',
  product: '杯子', font: '黑体', mark: link, license: link,
};
const sheet = {
  editable: true, kitId: kit.id, kitRevision: kit.revision, revision: 4,
  rows: [{ id: 'new', kind: 'price', kitRevision: 2, status: 'approved', approvedAt: '2026-02-01',
    scope: '家庭装', text: '¥39' }],
};
const original = Object.getOwnPropertyDescriptor(document, 'fonts');
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (original) Object.defineProperty(document, 'fonts', original);
  else Reflect.deleteProperty(document, 'fonts');
});

const button = (name: string) => screen.getByRole('button', { name });
async function start(response: () => Promise<Response>) {
  Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: Promise.resolve() } });
  const read = vi.fn().mockResolvedValueOnce(Response.json(sheet)).mockImplementationOnce(response)
    .mockResolvedValueOnce(Response.json(sheet));
  vi.stubGlobal('fetch', read);
  render(<LayerBatch projectId="local" kit={kit} />);
  fireEvent.click(screen.getByText(/批量换价签与文案/));
  fireEvent.change(await screen.findByLabelText('新价签图层'), { target: { value: 'new' } });
  expect(screen.getAllByText(/新增 → ¥39/)).toHaveLength(3);
  fireEvent.click(button('预览受影响图层'));
  return read;
}

it.each([401, 403, 404, 409, 200])('discards old approved options after a rejected refresh (%i)', async status => {
  const read = await start(async () => Response.json(status === 200 ? { ...sheet, editable: false } : {}, { status }));
  await screen.findByRole('status');
  expect(screen.queryAllByText(/¥39/)).toHaveLength(0);
  expect(screen.queryByLabelText('新价签图层')).toBeNull();
  expect(screen.queryByRole('button', { name: '下载图层包' })).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
  fireEvent.click(button('刷新授权条目'));
  const choice = await screen.findByLabelText('新价签图层');
  expect((choice as HTMLSelectElement).value).toBe('');
  expect(read).toHaveBeenCalledTimes(3);
  for (const [url, init] of read.mock.calls) {
    expect(url).toBe('/api/projects/local/brand-kits/kit/facts?revision=2');
    expect(init.method ?? 'GET').toBe('GET');
  }
});

it('does not resurrect a stale choice when a response arrives after closing the panel', async () => {
  let finish!: (r: Response) => void;
  const pending = new Promise<Response>((resolve) => { finish = resolve; });
  const read = await start(() => pending);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByText(/批量换价签与文案/));
  await waitFor(() => expect(read.mock.calls[1][1].signal.aborted).toBe(true));
  finish(Response.json(sheet));
  fireEvent.click(screen.getByText(/批量换价签与文案/));
  const choice = await screen.findByLabelText('新价签图层');
  expect((choice as HTMLSelectElement).value).toBe('');
  expect(read).toHaveBeenCalledTimes(3);
  expect(screen.queryByText(/新增 →/)).toBeNull();
});
