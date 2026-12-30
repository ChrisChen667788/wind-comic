/**
 * lib/repos/stage-model-repo — 3D 模型素材库的表(v13.35),走 DbDriver(SQLite / PG)。
 *
 * 去重:同一个用户传同一个文件只有一行(唯一索引 user_id + file_key,内容哈希),
 * 再传一次拿回原来那件 —— 两次并发上传也不会变成两行。
 */
import { nanoid } from 'nanoid';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { STAGE_SCENE_TYPE } from '../stage-blocking';
import type { ModelCategory, ModelGrade, StageModel } from '../stage-models';

interface Row {
  id: string; user_id: string; category: string; grade: string; model_group: string; name: string; prompt_en: string; tags: string;
  file_url: string; file_key: string; thumbnail: string; size_bytes: number; triangles: number; textures: number;
  width_m: number; height_m: number; depth_m: number; yaw_offset: number; solid: number; created_at: string; updated_at: string;
}

const list = (s: string): string[] => { try { const v = JSON.parse(s); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; } };

const toModel = (r: Row, usedCount = 0): StageModel => ({
  id: r.id, category: r.category as ModelCategory, grade: r.grade as ModelGrade, ...(r.model_group ? { modelGroup: r.model_group } : {}), name: r.name, promptEn: r.prompt_en, tags: list(r.tags),
  url: r.file_url, thumbnail: r.thumbnail, size: { w: Number(r.width_m), h: Number(r.height_m), d: Number(r.depth_m) },
  triangles: Number(r.triangles), textures: Number(r.textures), sizeBytes: Number(r.size_bytes), yawOffsetDeg: Number(r.yaw_offset), solid: Number(r.solid) === 1,
  usedCount, createdAt: r.created_at,
});

export interface NewStageModel {
  modelGroup?: string;
  userId: string; category: ModelCategory; grade: ModelGrade; name: string; promptEn: string; tags: string[];
  fileKey: string; thumbnail: string; sizeBytes: number; triangles: number; textures: number;
  size: { w: number; h: number; d: number }; yawOffsetDeg: number; solid: boolean;
}

/** 入库;同一用户已有同一个文件时返回原来那件,`reused: true`,新填的名字等不覆盖旧的 */
export async function createStageModel(m: NewStageModel): Promise<{ model: StageModel; reused: boolean }> {
  const id = nanoid(), ts = new Date().toISOString();
  const r = await getDbDriver().run(
    `INSERT INTO stage_models
      (id, user_id, category, grade, model_group, name, prompt_en, tags, file_url, file_key, thumbnail, size_bytes, triangles, textures, width_m, height_m, depth_m, yaw_offset, solid, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, file_key) DO NOTHING`,
    [id, m.userId, m.category, m.grade, m.modelGroup ?? '', m.name, m.promptEn, JSON.stringify(m.tags), `/api/serve-file?key=${m.fileKey}`, m.fileKey, m.thumbnail,
      m.sizeBytes, m.triangles, m.textures, m.size.w, m.size.h, m.size.d, m.yawOffsetDeg, m.solid ? 1 : 0, ts, ts],
  );
  const row = await getDbDriver().get<Row>('SELECT * FROM stage_models WHERE user_id = ? AND file_key = ?', [m.userId, m.fileKey]);
  if (!row) throw new Error('createStageModel: 写入后读不到');
  return { model: toModel(row), reused: r.changes === 0 };
}

export async function findStageModelByFile(userId: string, fileKey: string): Promise<StageModel | null> {
  const row = await getDbDriver().get<Row>('SELECT * FROM stage_models WHERE user_id = ? AND file_key = ?', [userId, fileKey]);
  return row ? toModel(row, (await countShotsByModel(userId)).get(row.id)) : null;
}

export async function countStageModels(userId: string): Promise<number> {
  const r = await getDbDriver().get<{ n: number }>('SELECT COUNT(*) AS n FROM stage_models WHERE user_id = ?', [userId]);
  return Number(r?.n ?? 0);
}

/** 这个用户的全部模型(总数有上限,见 MODELS_PER_USER);筛选与排序由 rankModels 做,口径与界面一致 */
export async function listStageModels(userId: string): Promise<StageModel[]> {
  const rows = await getDbDriver().query<Row>('SELECT * FROM stage_models WHERE user_id = ? ORDER BY updated_at DESC, id', [userId]);
  const used = rows.length ? await countShotsByModel(userId) : new Map<string, number>();
  return rows.map((r) => toModel(r, used.get(r.id)));
}

/**
 * 每件模型现在用在几个镜头里 —— 直接数舞台数据,不另外记账:
 * 从镜头上移走、删掉项目之后,另记的数字没有人去减,会一直虚高。
 * 看得到的项目 = 自己的 + 参与协作的。
 */
interface ShotReference { title: string; shot: number }
type ReferenceAudit = { id: string; url: string; stale: number; unreadable: number };
async function countShotsByModel(userId: string, target?: { id: string; refs: ShotReference[] }, audit?: ReferenceAudit): Promise<Map<string, number>> {
  const rows = await getDbDriver().query<{ data: string; title: string; shot_number: number }>(
    `SELECT a.data, p.title, a.shot_number FROM project_assets a JOIN projects p ON p.id = a.project_id
     WHERE a.type = ? AND (p.user_id = ? OR p.id IN (SELECT project_id FROM project_collaborators WHERE user_id = ?))
     ORDER BY p.updated_at DESC, p.id, a.shot_number`,
    [STAGE_SCENE_TYPE, userId, userId],
  );
  const out = new Map<string, number>();
  for (const { data, title, shot_number } of rows) {
    let scene: { props?: { modelId?: string; url?: string }[]; actors?: { standIn?: { modelId?: string; url?: string } }[] };
    try { scene = typeof data === 'string' ? JSON.parse(data) : data; } catch { if (audit) audit.unreadable++; continue; }
    // Legacy snapshots can omit either array. An empty object cannot prove the model is unused.
    if ((!Array.isArray(scene?.props) && !Array.isArray(scene?.actors)) ||
        !Array.isArray(scene?.props ?? []) || !Array.isArray(scene?.actors ?? [])) {
      if (audit) audit.unreadable++;
      continue;
    }
    if (audit) {
      const refs = [...(scene?.props ?? []), ...(scene?.actors ?? []).map(a => a?.standIn)];
      if (refs.some(item => item?.modelId === audit.id && item.url !== audit.url)) audit.stale++;
    }
    const ids = new Set([...(scene?.props ?? []).map((p) => p?.modelId), ...(scene?.actors ?? []).map((a) => a?.standIn?.modelId)]);
    if (target && ids.has(target.id)) target.refs.push({ title, shot: shot_number });
    for (const id of ids) if (id) out.set(id, (out.get(id) ?? 0) + 1);
  }
  return out;
}

export interface StageModelPatch {
  modelGroup?: string;
  category?: ModelCategory; grade?: ModelGrade; name?: string; promptEn?: string; tags?: string[];
  size?: { w: number; h: number; d: number }; yawOffsetDeg?: number; thumbnail?: string;
}

const COLUMN = { modelGroup: 'model_group', category: 'category', grade: 'grade', name: 'name', promptEn: 'prompt_en', yawOffsetDeg: 'yaw_offset', thumbnail: 'thumbnail' } as const;

/** 只改自己的;不是自己的和不存在一样返回 null */
export async function updateStageModel(id: string, userId: string, patch: StageModelPatch): Promise<StageModel | null> {
  const set: string[] = [], params: unknown[] = [];
  for (const [k, col] of Object.entries(COLUMN)) {
    const v = patch[k as keyof typeof COLUMN];
    if (v !== undefined) { set.push(`${col} = ?`); params.push(v); }
  }
  if (patch.tags) { set.push('tags = ?'); params.push(JSON.stringify(patch.tags)); }
  if (patch.size) { set.push('width_m = ?', 'height_m = ?', 'depth_m = ?'); params.push(patch.size.w, patch.size.h, patch.size.d); }
  if (set.length) {
    await getDbDriver().run(`UPDATE stage_models SET ${set.join(', ')}, updated_at = ? WHERE id = ? AND user_id = ?`, [...params, new Date().toISOString(), id, userId]);
  }
  return getStageModel(id, userId);
}

export async function stageModelSnapshot(db: DbExecutor, id: string, userId: string): Promise<StageModel | null> {
  const row = await db.get<Row>('SELECT * FROM stage_models WHERE id = ? AND user_id = ?', [id, userId]);
  return row ? toModel(row) : null;
}

export async function getStageModel(id: string, userId: string): Promise<StageModel | null> {
  const model = await stageModelSnapshot(getDbDriver(), id, userId);
  if (model) model.usedCount = (await countShotsByModel(userId)).get(id) ?? 0;
  return model;
}

/** 只删库里这一条;文件由定时清理按引用回收 —— 已经摆进镜头的模型不受影响 */
export async function deleteStageModel(id: string, userId: string): Promise<boolean> {
  return (await getDbDriver().run('DELETE FROM stage_models WHERE id = ? AND user_id = ?', [id, userId])).changes > 0;
}

export async function modelShotReferences(id: string, userId: string): Promise<ShotReference[] | null> {
  const db = getDbDriver();
  if (!await db.get('SELECT id FROM stage_models WHERE id = ? AND user_id = ?', [id, userId])) return null;
  const refs: ShotReference[] = [];
  await countShotsByModel(userId, { id, refs });
  return refs;
}


export async function modelReferenceAudit(userId: string, id: string, url: string) {
  const audit = { id, url, stale: 0, unreadable: 0 };
  const shots = (await countShotsByModel(userId, undefined, audit)).get(id) ?? 0;
  return { shots, stale: audit.stale, unreadable: audit.unreadable };
}
