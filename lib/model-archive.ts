import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { contentHashKey, LOCAL_STORAGE_ROOT, isS3Mode } from './storage';
import { MODEL_FILE_MAX_MB, type StageModel } from './stage-models';
import { readGlb } from './glb';
import { getDbDriver } from './db-driver';
import { modelReferenceAudit } from './repos/stage-model-repo';

export type ArchiveFileState = 'ready' | 'missing' | 'remote' | 'unreadable' | 'damaged';
export const archiveKey = (url: string) => url.match(/^\/api\/serve-file\?key=([a-f0-9]{32})$/)?.[1];
export async function inspectArchiveFile(url: string, ext: 'glb' | 'png'): Promise<ArchiveFileState> {
  const key = archiveKey(url);
  if (!key) return url ? 'unreadable' : 'missing';
  try {
    const file = await open(
      join(LOCAL_STORAGE_ROOT, key + '.' + ext),
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
    );
    try {
      const stat = await file.stat();
      if (!stat.isFile()) return 'unreadable';
      if (stat.size < 16 || stat.size > (ext === 'glb' ? MODEL_FILE_MAX_MB : 4) * 1024 * 1024)
        return 'damaged';
      const bytes = await file.readFile();
      if (bytes.length !== stat.size || contentHashKey(bytes) !== key) return 'damaged';
      if (ext === 'glb') return readGlb(bytes).ok ? 'ready' : 'damaged';
      return bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ? 'ready' : 'damaged';
    } finally {
      await file.close();
    }
  } catch (e) {
    return (e as NodeJS.ErrnoException)?.code === 'ENOENT'
      ? isS3Mode()
        ? 'remote'
        : 'missing'
      : 'unreadable';
  }
}

export async function auditModelArchive(owner: string, model: StageModel) {
  const original = await inspectArchiveFile(model.url, 'glb');
  const preview = await inspectArchiveFile(model.thumbnail, 'png');
  const receipt = await getDbDriver().get<{ jobs: string | number; records: string | number }>(
    `SELECT COUNT(*) AS jobs, COUNT(e.job_id) AS records FROM stage_model_jobs j
  LEFT JOIN stage_model_credit_events e ON e.user_id=j.user_id AND e.job_id=j.id
  WHERE j.user_id=? AND j.model_id=?`,
    [owner, model.id],
  );
  const references = await modelReferenceAudit(owner, model.id, model.url);
  const jobs = Number(receipt?.jobs ?? 0);
  const recorded = Number(receipt?.records ?? 0);
  return { original, preview, jobs, recorded, references };
}
