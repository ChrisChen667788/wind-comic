import { createHash } from 'node:crypto';

/** Version of the complete script asset, including shot edits and previous reviews. */
export function scriptAssetRevision(raw: string) {
  return createHash('sha256').update(raw).digest('hex');
}
