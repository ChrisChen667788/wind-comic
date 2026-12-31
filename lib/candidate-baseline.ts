import { createHash } from 'node:crypto';
import type { AssetRow } from './repos/asset-repo';

/** A new batch refers to the storyboard as it was before generation. A missing
 * frame is an explicit baseline. Older batches omit the field altogether. */
export function storyboardBaseline(row: AssetRow | null): string | null {
  if (!row) return null;
  // In-place edits do not always increment version. Include the actual content
  // without copying the old image, prompt or its storage URL into the batch.
  return createHash('sha256').update(JSON.stringify([
    row.id, row.version, row.updated_at, row.data, row.media_urls, row.persistent_url,
  ])).digest('hex');
}
