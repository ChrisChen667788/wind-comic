import { expect, it } from 'vitest';
import { ProxyCache } from '@/lib/clip-proxy';
import { originalInputs } from '@/lib/recompose-originals';
import { serveFilePathUrl } from '@/lib/serve-file-sign';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

it('caps review cache size by bytes and evicts the least recently viewed clip', () => {
  const cache = new ProxyCache(4);
  cache.keep('a', Buffer.from('aa'));
  cache.keep('b', Buffer.from('bb'));
  expect(cache.get('a')?.toString()).toBe('aa');
  cache.keep('c', Buffer.from('cc'));
  expect(cache.get('b')).toBeUndefined();
  cache.keep('c', Buffer.from('c'));
  cache.keep('d', Buffer.from('d'));
  expect(cache.get('a')?.toString()).toBe('aa');
  cache.keep('large', Buffer.alloc(5));
  expect(cache.get('large')).toBeUndefined();
  expect(cache.get('d')?.toString()).toBe('d');
});
it('resolves only retained originals, never falling back to unverified local paths or data URLs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wc-orig-'));
  const origin = 'http://localhost';
  try {
    const path = join(dir, 'x.mp4');
    writeFileSync(path, 'local clip');
    const rows = [
      { shotNumber: 3, videoUrl: 'https://example.invalid/remote.mp4' },
      { shotNumber: 2, videoUrl: serveFilePathUrl(path) },
      { shotNumber: 4, videoUrl: '' },
    ];
    const resolve = (keep?: number[], drop: number[] = []) =>
      originalInputs(rows, [2, 3, 4, 5], keep, new Set(drop), origin);
    await expect(resolve()).rejects.toMatchObject({ shots: [4, 5] });
    await expect(resolve([10, 3, 10])).rejects.toMatchObject({ shots: [10] });
    await expect(resolve(undefined, [4, 5])).resolves.toEqual([{ shotNumber: 2, videoUrl: path }, rows[0]]);
    await expect(resolve([3], [3])).resolves.toEqual([]);
    for (const videoUrl of [
      path,
      'data:video/mp4;base64,AAAA',
      serveFilePathUrl(path).split('&')[0],
      serveFilePathUrl(dir),
    ]) {
      rows[1].videoUrl = videoUrl;
      await expect(resolve([2])).rejects.toMatchObject({ shots: [2] });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
