import { createHash } from 'node:crypto';
import { inventorySources } from '../project-inventory';
import { stateLabels, type RightsUse } from '../asset-rights';
import { projectAttachment, projectRights } from './asset-rights';
import { listAssetsByType } from './asset-repo';
import type { TrimSource } from '../clip-trim';
export async function trimSources(id: string, purpose: RightsUse) {
  const [rows, report] = await Promise.all([listAssetsByType(id, 'video'), projectRights(id, purpose)]);
  const rights = new Map(report.rows.map((r) => [r.ref, r]));
  const items: TrimSource[] = [],
    local = new Map<string, string>();
  for (const row of rows) {
    const shot = row.shot_number;
    if (shot == null || shot < 1 || !Number.isSafeInteger(shot)) continue;
    for (const [slot, url] of inventorySources(row).entries()) {
      const { ref, fingerprint } = projectAttachment(id, row.id, slot, url || '', row.version);
      const grant = rights.get(ref);
      const issue = !url
        ? '缺少文件'
        : !url.startsWith('/api/serve-file?')
          ? '需先保存到本机'
          : !grant
            ? '授权未登记'
            : grant.fingerprint !== fingerprint
              ? '素材已替换'
              : grant.state === 'ok'
                ? ''
                : stateLabels[grant.state];
      const revision = createHash('sha256')
        .update(JSON.stringify([id, shot, ref, fingerprint, purpose, grant?.revision, issue, row.updated_at]))
        .digest('hex');
      items.push({ ref, revision, shot, slot: slot + 1, issue });
      if (!issue && url) local.set(ref, url);
    }
  }
  items.sort((a, b) => a.shot - b.shot || a.slot - b.slot || a.ref.localeCompare(b.ref));
  return { items, local };
}
