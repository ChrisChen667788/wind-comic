import { stat } from 'node:fs/promises';
import { resolveLocalMediaPath } from './media-local-path';

export class MissingOriginals extends Error {
  constructor(readonly shots: number[]) {
    super('以下镜头的原片缺失或不可用，请恢复后再合成，或明确排除这些镜头。镜号 ' + shots.join('、'));
  }
}

// Deliberately keep the review cache out of the final media lookup. The composer
// receives the verified local path, or an original URL for its guarded downloader.
export async function originalInputs<T extends { shotNumber: number; videoUrl: string }>(
  assets: T[],
  expected: number[],
  keep: number[] | undefined,
  drop: Set<number>,
  origin: string,
): Promise<T[]> {
  const wanted = new Set(keep ?? [...expected, ...assets.map((c) => c.shotNumber)]);
  for (const n of drop) wanted.delete(n);
  const missing = new Set(wanted);
  const unavailable = new Set<number>();
  const selected: T[] = [];
  for (const clip of assets) {
    const n = clip.shotNumber;
    if (!wanted.has(n)) continue;
    missing.delete(n);
    const raw = typeof clip.videoUrl === 'string' ? clip.videoUrl.trim() : '';
    let source = '';
    try {
      const url = new URL(raw, origin);
      if (url.origin === origin && url.pathname === '/api/serve-file') {
        const file = await resolveLocalMediaPath(url.pathname + url.search, { allowRemote: false });
        if (file) {
          const info = await stat(file.path);
          if (info.isFile() && info.size > 0) source = file.path;
        }
      } else if (/^https?:\/\//i.test(raw)) source = raw;
    } catch {
      /* Report only the shot number. */
    }
    if (!source) unavailable.add(n);
    else selected.push({ ...clip, videoUrl: source });
  }
  const failed = [...new Set([...missing, ...unavailable])].sort((a, b) => a - b);
  if (failed.length) throw new MissingOriginals(failed);
  return selected.sort((a, b) => a.shotNumber - b.shotNumber);
}
