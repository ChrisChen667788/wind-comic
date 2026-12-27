import { createHmac, randomBytes } from 'node:crypto';
import { maxManifestRows, type CaptionSummary, type ProjectManifest } from './portable-manifest';
import { pickScriptAsset } from './script-asset';
import type { AssetRow } from './repos/asset-repo';
import { computeTracks } from './timeline-tracks';

// Use one project-specific digest for each complete track aspect. Do not publish
// dialogue, individual line hashes, shot IDs, provider details or paths.
function scopedSigner(id: string) {
  const runtime = globalThis as typeof globalThis & { windManifestSecret?: Buffer };
  const secret = process.env.JWT_SECRET || (runtime.windManifestSecret ??= randomBytes(32));
  const key = createHmac('sha256', secret)
    .update(JSON.stringify(['wind:inventory:v2', id]))
    .digest();
  return (field: string, data: unknown) =>
    createHmac('sha256', key)
      .update(JSON.stringify([field, data]))
      .digest('hex');
}

export async function withCaptionSummary(
  id: string,
  rows: AssetRow[],
  inventory: ProjectManifest,
): Promise<ProjectManifest> {
  const sign = scopedSigner(id);
  const scripts = rows
    .filter((r) => r.project_id === id && r.type === 'script')
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const primary = pickScriptAsset(scripts).row;
  let captions: CaptionSummary | null = null;
  try {
    const script = primary && JSON.parse(primary.data);
    if (Array.isArray(script?.shots) && script.shots.length <= maxManifestRows) {
      // Follow the editable timeline, including user overrides and narration.
      const { subtitle } = await computeTracks(id, script);
      if (
        subtitle.length <= maxManifestRows &&
        subtitle.every(
          (s) => typeof s.label === 'string' && Number.isFinite(s.startSec) && Number.isFinite(s.durationSec),
        )
      ) {
        captions = {
          count: subtitle.length,
          text: sign(
            'text',
            subtitle.map((s) => s.label),
          ),
          timing: sign(
            'timing',
            subtitle.map((s) => [s.startSec, s.durationSec, !!s.muted]),
          ),
        };
      }
    }
  } catch {
    // Projects without a readable primary timeline can still compare media.
  }
  return { ...inventory, version: 2, scope: sign('scope', null), captions };
}
