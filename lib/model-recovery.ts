import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, rename, link, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { revisionState } from './model-revision';
import { stageModelSnapshot } from './repos/stage-model-repo';
import { getDbDriver } from './db-driver';
import { archiveKey, inspectArchiveFile } from './model-archive';
import { contentHashKey, LOCAL_STORAGE_ROOT, isS3Mode, storagePut } from './storage';
import { STAGE_SCENE_TYPE } from './stage-blocking';
import type { StageModel } from './stage-models';

export class RecoveryConflict extends Error {}

// Only restore the bytes for this exact content address. Preserve damaged bytes outside the serving directory.
export async function restoreBytes(bytes: Buffer, ext: 'glb' | 'png') {
  const key = contentHashKey(bytes);
  const url = '/api/serve-file?key=' + key;
  const state = await inspectArchiveFile(url, ext);
  if (state === 'ready') return { url, reused: true, localOnly: false };
  if (state === 'unreadable') throw new RecoveryConflict('文件无法安全读取，请核对存储权限。');
  await mkdir(LOCAL_STORAGE_ROOT, { recursive: true });
  const dest = join(LOCAL_STORAGE_ROOT, key + '.' + ext);
  const temp = dest + '.restore-' + randomUUID();
  await writeFile(temp, bytes, { flag: 'wx', mode: 0o600 });
  try {
    if (state === 'damaged') {
      const backup = join(LOCAL_STORAGE_ROOT, '..', 'recovery-backups');
      await mkdir(backup, { recursive: true, mode: 0o700 });
      await link(dest, join(backup, key + '-' + randomUUID() + '.' + ext));
      await rename(temp, dest);
    } else {
      try {
        await link(temp, dest);
      } catch (e) {
        if ((e as NodeJS.ErrnoException)?.code !== 'EEXIST') throw e;
      }
    }
  } finally {
    await unlink(temp).catch(() => {});
  }
  if ((await inspectArchiveFile(url, ext)) !== 'ready')
    throw new RecoveryConflict('恢复后未通过文件核对，请检查存储。');
  const localOnly =
    isS3Mode() &&
    (await storagePut(bytes, ext === 'glb' ? 'model/gltf-binary' : 'image/png', '.' + ext)).driver !== 's3';
  return { url, reused: false, localOnly };
}

export async function reconnectModel(owner: string, model: StageModel, thumbnail: string, fixLinks: boolean) {
  const db = getDbDriver();
  return db.transaction(async (tx) => {
    // Guard against concurrent model edits. The content URL and placement do not change.
    const update = await tx.run(
      `UPDATE stage_models SET thumbnail=?, updated_at=?
    WHERE user_id=? AND id=? AND file_key=? AND file_url=? AND thumbnail=? AND category=? AND yaw_offset=?`,
      [
        thumbnail,
        new Date().toISOString(),
        owner,
        model.id,
        archiveKey(model.url),
        model.url,
        model.thumbnail,
        model.category,
        model.yawOffsetDeg,
      ],
    );
    // Check the full revision under the update lock. A conflict rolls back the thumbnail too.
    const saved = update.changes === 1 ? await stageModelSnapshot(tx, model.id, owner) : null;
    if (!saved || revisionState(saved) !== revisionState(model)) throw new RecoveryConflict('模型已变化，请刷新后重新核对。');
    if (!fixLinks) return 0;
    const rows = await tx.query<{ id: string; data: string }>(
      `SELECT a.id,a.data FROM project_assets a JOIN projects p ON a.project_id=p.id WHERE a.type=? AND p.user_id=?`,
      [STAGE_SCENE_TYPE, owner],
    );
    let repaired = 0;
    for (const row of rows) {
      type Ref = { modelId?: string; url?: string };
      let scene: { props?: Ref[]; actors?: { standIn?: Ref }[] };
      try {
        scene = JSON.parse(row.data);
      } catch {
        continue;
      }
      if (!Array.isArray(scene?.props ?? []) || !Array.isArray(scene?.actors ?? [])) continue;
      const refs = [...(scene?.props ?? []), ...(scene?.actors ?? []).map((a) => a?.standIn)];
      let changed = false;
      for (const ref of refs) {
        if (ref?.modelId !== model.id || ref.url === model.url) continue;
        ref.url = model.url;
        changed = true;
      }
      if (!changed) continue;
      const result = await tx.run(
        `UPDATE project_assets SET data=?, updated_at=? WHERE id=? AND data=? AND type=?
     AND project_id IN (SELECT id FROM projects WHERE user_id=?)`,
        [JSON.stringify(scene), new Date().toISOString(), row.id, row.data, STAGE_SCENE_TYPE, owner],
      );
      if (result.changes !== 1) throw new RecoveryConflict('镜头正在修改，本次引用更新已撤回，请重新检查。');
      repaired++;
    }
    return repaired;
  });
}
