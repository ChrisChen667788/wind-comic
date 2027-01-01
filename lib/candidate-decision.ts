import { createHash } from 'node:crypto';
import type { AssetRow } from './repos/asset-repo';

export function candidateRevision(batch: AssetRow, board: AssetRow | null) {
  return createHash('sha256')
    .update(JSON.stringify([batch.id, batch.project_id, batch.shot_number, batch.data, board]))
    .digest('hex');
}
