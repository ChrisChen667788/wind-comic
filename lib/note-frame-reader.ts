import { createHash } from 'node:crypto';
import { listAssetsByType } from '@/lib/repos/asset-repo';
import { inventorySources } from '@/lib/project-inventory';
import { decodedPicture } from '@/lib/decoded-picture';
import type { PinnedFrame } from './frame-note';
export async function videos(project: string, shot: number) {
  return (await listAssetsByType(project, 'video'))
    .filter((v) => v.shot_number === shot)
    .map((v) => {
      const url = inventorySources(v)[0];
      const ref = createHash('sha256')
        .update(JSON.stringify([project, v.id, v.version, url]))
        .digest('hex');
      const binding = createHash('sha256')
        .update(JSON.stringify([project, v.id]))
        .digest('hex');
      return { ref, url, binding, version: v.version };
    });
}
export async function inspect(
  project: string,
  shot: number,
  ref: string,
  at: number | { atSec: number },
  signal: AbortSignal,
): Promise<PinnedFrame | null> {
  const match = (await videos(project, shot)).find((v) => v.ref === ref);
  if (!match?.url) return null;
  const p = await decodedPicture(match.url, at, signal, true);
  if (p.state !== 'ready' || !p.digest || !p.count) return null;
  const revision = createHash('sha256')
    .update(JSON.stringify([ref, p.digest]))
    .digest('hex');
  return {
    shot,
    revision,
    binding: match.binding,
    version: match.version,
    count: p.count,
    image: p.image,
    ...p.timing,
  };
}
