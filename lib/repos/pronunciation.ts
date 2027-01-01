import { getDbDriver, type DbExecutor } from '../db-driver';
import { createAsset, deleteAssetsByType } from './asset-repo';
import { parseReadings, readingFor, type Reading } from '../pronunciation';

const kind = 'pronunciation';
export async function projectReadings(id: string, tx: DbExecutor = getDbDriver()) {
  const row = await tx.get<{ id: string; data: string }>(
    'SELECT id,data FROM project_assets WHERE project_id=? AND type=? ORDER BY updated_at DESC,id DESC LIMIT 1',
    [id, kind],
  );
  if (!row) return { revision: 'empty', entries: [] as Reading[] };
  const entries = parseReadings(JSON.parse(row.data)?.entries);
  if (!entries) throw Error('项目发音词典暂不可用，请检查保存的词条。');
  return { revision: row.id, entries };
}
export async function projectReader(projectId?: string | null) {
  return readingFor(projectId ? (await projectReadings(projectId)).entries : []);
}

// An empty list is also stored as a revision. Clearing the last term cannot revive an old form.
export async function saveReadings(id: string, user: string, entries: Reading[], revision: string) {
  const driver = getDbDriver();
  return driver.transaction(async (tx) => {
    const owner = await tx.get<{ user_id: string }>(
      'SELECT user_id FROM projects WHERE id=?' + (driver.dialect === 'postgres' ? ' FOR UPDATE' : ''),
      [id],
    );
    if (
      !owner ||
      (owner.user_id !== user &&
        !(await tx.get(
          "SELECT 1 FROM project_collaborators WHERE project_id=? AND user_id=? AND role='editor'" +
            (driver.dialect === 'postgres' ? ' FOR UPDATE' : ''),
          [id, user],
        )))
    )
      return { status: 403, message: '项目编辑权限已变化。' };
    const current = await projectReadings(id, tx);
    if (current.revision !== revision)
      return { status: 409, message: '词典已被其他人修改。请保留你的改动，核对新版后再保存。' };
    if (JSON.stringify(current.entries) === JSON.stringify(entries)) return { status: 200, ...current };
    await deleteAssetsByType(id, kind, tx);
    const row = await createAsset(
      { projectId: id, type: kind, name: '项目发音词典', data: { entries }, version: 1 },
      tx,
    );
    return { status: 200, revision: row.id, entries };
  });
}
