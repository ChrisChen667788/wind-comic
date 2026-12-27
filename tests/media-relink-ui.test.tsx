import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createHash, webcrypto } from 'node:crypto';
import { MediaRelink } from '@/components/project/media-relink';

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const target = {
  ref: 'a'.repeat(64),
  match: hash(hash('take')),
  full: true,
  bytes: 4,
  kind: 'video',
  shot: 3,
  slot: 0,
  version: 2,
};
const file = (name: string, text: string) =>
  Object.assign(new File([text], name, { type: 'video/mp4' }), {
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
  });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function setup(result: 'success' | 'stale' | 'offline', targets = [target]) {
  const calls: RequestInit[] = [];
  const revoke = vi.fn();
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = () => 'blob:preview';
      static revokeObjectURL = revoke;
    },
  );
  vi.stubGlobal('fetch', async (url: string, opts: RequestInit) => {
    expect(url).toBe('/api/projects/film/media-relink');
    calls.push(opts);
    if (opts.method === 'PUT') {
      return result === 'stale'
        ? Response.json({ message: '素材已变化，请重新查找。' }, { status: 409 })
        : Response.json({ restored: true });
    }
    if (calls.length > 1 && result === 'offline') throw Error('offline');
    return Response.json({ missing: calls.length > 1 ? [] : targets, unverified: 0, oversized: 0 });
  });
  const view = render(<MediaRelink projectId="film" close={() => view.unmount()} />);
  expect(calls).toEqual([]);
  fireEvent.click(await screen.findByText('查找缺失媒体'));
  const input = await screen.findByLabelText('选择本机原片');
  expect(screen.getByText(/镜头 3 · 视频 · 版本 2 · 文件 1/)).toBeTruthy();
  return { calls, revoke, pick: (...files: File[]) => fireEvent.change(input, { target: { files } }) };
}

it('matches renamed originals locally and sends only the selected bytes on explicit confirmation', async () => {
  const { calls, pick, revoke } = await setup('success');
  const wrong = file('original.mp4', 'fake');
  pick(wrong);
  await screen.findByText(/没有内容一致/);
  expect(screen.queryByText('确认恢复原片')).toBeNull();
  const right = file('renamed.mp4', 'take');
  pick(wrong, right);
  await screen.findByText(/匹配到 1 条引用/);
  // A match renders first. Candidate sets the video URL in a subsequent effect.
  await waitFor(() => expect(document.querySelector('video')?.getAttribute('src')).toBe('blob:preview'));
  expect(calls.map((c) => c.method)).toEqual(['GET']);
  fireEvent.click(screen.getByText('确认恢复原片'));
  await screen.findByText(/原片已恢复/);
  expect(calls.map((c) => c.method)).toEqual(['GET', 'PUT', 'GET']);
  expect(calls[1].body).toBe(right);
  expect(new Headers(calls[1].headers).get('x-wind-reference')).toBe(target.ref);
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:preview'));
  expect(screen.queryByText('确认恢复原片')).toBeNull();
});

it.each(['stale', 'offline'] as const)(
  'drops the selection after %s instead of offering an unsafe retry',
  async (result) => {
    const { calls, pick } = await setup(result);
    pick(file('moved.mp4', 'take'));
    fireEvent.click(await screen.findByText('确认恢复原片'));
    await screen.findByText(result === 'stale' ? /素材已变化/ : /原片已恢复。刷新清单失败/);
    expect(screen.queryByText('确认恢复原片')).toBeNull();
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  },
);

it('closing a preview revokes the blob and makes no upload', async () => {
  const { calls, revoke, pick } = await setup('success');
  pick(file('moved.mp4', 'take'));
  await screen.findByText('确认恢复原片');
  await waitFor(() => expect(document.querySelector('video')?.getAttribute('src')).toBe('blob:preview'));
  fireEvent.click(screen.getByRole('button', { name: '关闭' }));
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:preview'));
  expect(calls.map((c) => c.method)).toEqual(['GET']);
});

it('keeps the full filename visible and confirms only the chosen shot among multiple matches', async () => {
  const other = { ...target, ref: 'b'.repeat(64), match: hash(hash('clip')), shot: 12 };
  const { calls, pick } = await setup('success', [target, other]);
  const selected = file('production-2026-renamed-the-long-original-title.mp4', 'clip');
  pick(file('moved.mp4', 'take'), selected);
  fireEvent.change(await screen.findByLabelText('匹配的素材'), { target: { value: '1' } });
  expect(screen.getByText(/production-2026-renamed-the-long-original-title.mp4/)).toBeTruthy();
  expect(calls.map((c) => c.method)).toEqual(['GET']);
  fireEvent.click(screen.getByText('确认恢复原片'));
  await screen.findByText(/原片已恢复/);
  expect(calls[1].body).toBe(selected);
  expect(new Headers(calls[1].headers).get('x-wind-reference')).toBe(other.ref);
});
