import { getDbDriver, type DbExecutor } from '../db-driver';
import { createAsset, deleteAssetsByType } from './asset-repo';
import {
  parseReadings,
  readingFor,
  type Reading,
  type ApprovedReading,
  type ReadingDecision,
  readingDecision,
} from '../pronunciation';

const kind = 'pronunciation';
export async function projectReadings(id: string, tx: DbExecutor = getDbDriver()) {
  const row = await tx.get<{ id: string; data: string }>(
    'SELECT id,data FROM project_assets WHERE project_id=? AND type=? ORDER BY updated_at DESC,id DESC LIMIT 1',
    [id, kind],
  );
  if (!row) return { revision: 'empty', entries: [] as Reading[], approved: [] as ApprovedReading[] };
  const saved = JSON.parse(row.data);
  const entries = parseReadings(saved?.entries);
  if (!entries) throw Error('项目发音词典暂不可用，请检查保存的词条。');
  const approved: ApprovedReading[] = [];
  if (saved.approved !== undefined && !Array.isArray(saved.approved)) throw Error('Invalid reading review');
  for (const item of saved.approved ?? []) {
    const decision = readingDecision({ ...item, action: 'confirm' });
    if (
      decision?.action !== 'confirm' ||
      !entries.some((r) => r.word === decision.word) ||
      approved.some((a) => a.word === decision.word)
    )
      throw Error('Invalid reading review');
    const { word, category, startMs, endMs } = decision;
    approved.push({ word, category, startMs, endMs });
  }
  return { revision: row.id, entries, approved };
}
export async function projectReader(projectId?: string | null) {
  return readingFor(projectId ? (await projectReadings(projectId)).entries : []);
}

// An empty list is also stored as a revision. Clearing the last term cannot revive an old form.
export async function saveReadings(
  id: string,
  user: string,
  entries: Reading[] | null,
  revision: string,
  decision?: ReadingDecision,
) {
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
    let approved = current.approved;
    if (decision) {
      const action = readingDecision(decision);
      if (!action || !current.entries.some((r) => r.word === action.word))
        return { status: 400, message: '请选择已保存的词条和有效试听范围。' };
      const exists = approved.some((x) => x.word === action.word);
      if (action.action === 'unlock') {
        if (!exists) return { status: 409, message: '请重新读取词典。' };
        approved = approved.filter((x) => x.word !== action.word);
      } else {
        if (exists) return { status: 409, message: '请先解锁已确认的读音。' };
        const { word, category, startMs, endMs } = action;
        approved = [...approved, { word, category, startMs, endMs }];
      }
      entries = current.entries;
    } else {
      if (!entries) return { status: 400, message: '词条格式有误。' };
      for (const item of approved) {
        const a = current.entries.find((r) => r.word === item.word),
          b = entries.find((r) => r.word === item.word);
        if (!a || !b || a.reading !== b.reading || a.region !== b.region)
          return { status: 409, message: '词典含已确认的读音，请先在试听区解锁对应词条。' };
      }
      if (JSON.stringify(current.entries) === JSON.stringify(entries)) return { status: 200, ...current };
    }
    await deleteAssetsByType(id, kind, tx);
    const row = await createAsset(
      { projectId: id, type: kind, name: '项目发音词典', data: { entries, approved }, version: 1 },
      tx,
    );
    return { status: 200, revision: row.id, entries, approved };
  });
}
