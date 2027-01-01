import { createHash } from 'node:crypto';
import { inventorySources } from '../project-inventory';
import { projectAttachment, projectRights } from './asset-rights';
import { stateLabels } from '../asset-rights';
import { listProjectAssets } from './asset-repo';
import { pickScriptAsset } from '../script-asset';
import type { AudioItem } from '../audio-measure';
import { trackKinds } from '../audio-measure';
const hash = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
export async function projectTracks(id: string, purpose: 'internal' | 'public' | 'commercial' = 'internal') {
  const [rows, grant] = await Promise.all([listProjectAssets(id), projectRights(id, purpose)]);
  const rights = new Map(grant.rows.map((r) => [r.ref, r]));
  const project = pickScriptAsset(rows.filter((r) => r.type === 'script')).row;
  const scriptMark = hash(project?.data ?? null);
  const starts = new Map<number, number | null>();
  let script: any;
  try {
    script = JSON.parse(project?.data || '{}');
  } catch {
    script = {};
  }
  let cursor: number | null = 0;
  for (const s of Array.isArray(script?.shots) ? script.shots : []) {
    if (!s || !Number.isSafeInteger(s.shotNumber) || s.shotNumber < 1 || starts.has(s.shotNumber)) {
      if (s) starts.set(s.shotNumber, null);
      cursor = null;
      continue;
    }
    starts.set(s.shotNumber, cursor);
    if (cursor === null || !Number.isFinite(s.duration) || s.duration <= 0 || s.duration > 86400)
      cursor = null;
    else cursor += Math.round(s.duration * 1000);
  }
  const tracks: AudioItem[] = [];
  const inputs = new Map<string, { url: string; id: string; data: string }>();
  for (const row of rows
    .filter((r) => Object.hasOwn(trackKinds, r.type))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id))) {
    const shot = row.shot_number;
    for (const [slot, url] of inventorySources(row).entries()) {
      const { ref, fingerprint } = projectAttachment(id, row.id, slot, url || '', row.version);
      const r = rights.get(ref);
      const issue = !url
        ? '缺少文件'
        : !url.startsWith('/api/serve-file?')
          ? '需先保存到本机'
          : !r
            ? '授权未登记'
            : r.fingerprint !== fingerprint
              ? '素材已更换'
              : r.state !== 'ok'
                ? stateLabels[r.state]
                : '';
      const startMs = shot == null ? 0 : (starts.get(shot) ?? null);
      const revision = hash([id, ref, fingerprint, r?.revision, issue, row.updated_at, startMs, scriptMark]);
      tracks.push({
        ref,
        revision,
        shot,
        startMs,
        name: r?.name || trackKinds[row.type],
        kind: row.type,
        issue,
      });
      if (!issue && url) inputs.set(ref, { url, id: row.id, data: row.data });
    }
  }
  return { tracks, inputs };
}
