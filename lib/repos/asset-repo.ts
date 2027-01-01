/**
 * v4.2.3 — 项目资产仓库 (async, 走 DbDriver).
 *
 * PG 迁移分模块异步化第三个模块 (auth / projects 之后): project_assets 域.
 * 走异步 DbDriver, SQLite/PG 双驱动, 占位符统一 `?`.
 *
 * 单测: tests/v4-2-3-asset-repo.test.ts.
 */

import { generalAssetFilter, privateAssetTypes } from '../asset-visibility';
import { nanoid } from 'nanoid';
import { applyProvenance } from '@/lib/placeholder-provenance';
import { latestStoryboardByShot } from '@/lib/storyboard-latest';
import { getDbDriver, isUniqueViolation } from '../db-driver';
import type { DbExecutor } from '@/lib/db-driver';

export interface AssetRow {
  id: string;
  project_id: string;
  type: string;
  name: string;
  data: string;
  media_urls: string | null;
  /**
   * v2.9 资产持久化副本 URL (/api/serve-file?key=...). 外链/tmp 会过期,
   * 这一列指向本地落盘的稳定副本; normalizeAssetRow 会优先用它。
   * ⚠️ 必须 SELECT 出来 —— v4.2.3 异步化时漏选此列, 导致历史项目图片/视频
   * 回退到已过期的 media_urls → 404 无法查看 (regression, 见 tests/v6-0-1).
   */
  persistent_url: string | null;
  shot_number: number | null;
  version: number;
  created_at: string;
  updated_at: string;
}

const COLS = 'id, project_id, type, name, data, media_urls, persistent_url, shot_number, version, created_at, updated_at';

export async function listProjectAssets(projectId: string, exec?: DbExecutor): Promise<AssetRow[]> {
  return (exec ?? getDbDriver()).query<AssetRow>(
    `SELECT ${COLS} FROM project_assets WHERE project_id = ? AND ${generalAssetFilter} ORDER BY type, shot_number`,
    [projectId, ...privateAssetTypes],
  );
}

export async function listAssetsByType(projectId: string, type: string, exec?: DbExecutor): Promise<AssetRow[]> {
  return (exec ?? getDbDriver()).query<AssetRow>(
    `SELECT ${COLS} FROM project_assets WHERE project_id = ? AND type = ? ORDER BY shot_number`,
    [projectId, type],
  );
}

/**
 * v13.10:分镜行,每镜一行(同镜多行取最后插入的那行,镜头级字段沿用旧行 —— 口径见 lib/storyboard-latest)。
 * 读分镜一律走这两个,不要 listAssetsByType(…, 'storyboard') 自己挑(门禁 storyboard-row-must-use-latest)。
 */
export async function listLatestStoryboards(projectId: string, exec?: DbExecutor): Promise<AssetRow[]> {
  return latestStoryboardByShot(await listAssetsByType(projectId, 'storyboard', exec));
}

/** v13.10:某一镜当前的分镜行(口径同 listLatestStoryboards);没有返回 null */
export async function getLatestStoryboard(projectId: string, shotNumber: number, exec?: DbExecutor): Promise<AssetRow | null> {
  const rows = await (exec ?? getDbDriver()).query<AssetRow>(
    `SELECT ${COLS} FROM project_assets WHERE project_id = ? AND type = 'storyboard' AND shot_number = ?`,
    [projectId, shotNumber],
  );
  return latestStoryboardByShot(rows)[0] ?? null;
}

export async function getLatestCandidateSet(projectId: string, shotNumber: number, exec?: DbExecutor): Promise<AssetRow | null> {
  return (exec ?? getDbDriver()).get<AssetRow>(
    `SELECT ${COLS} FROM project_assets WHERE project_id = ? AND type = 'candidate_set' AND shot_number = ?
     ORDER BY created_at DESC, id DESC LIMIT 1`,
    [projectId, shotNumber],
  );
}

export async function getAsset(id: string, exec?: DbExecutor): Promise<AssetRow | null> {
  // v12.303:可传 executor —— 事务内插入后要用**同一连接**回读,
  // 否则 PG 会从池里另取 client,看不到未提交的行(SQLite 同连接侥幸能过,双驱动下就是坑)。
  return (exec ?? getDbDriver()).get<AssetRow>(`SELECT ${COLS} FROM project_assets WHERE id = ?`, [id]);
}

export interface CreateAssetInput {
  projectId: string;
  type: string;
  name: string;
  data?: unknown;
  mediaUrls?: string[];
  shotNumber?: number | null;
  version?: number;
  /** v9.0.1: 自定义 id (默认 nanoid; 如 storyboard 重生用 `sb-...`) */
  id?: string;
  /** v9.0.1: 落库持久化副本 URL */
  persistentUrl?: string | null;
  videoTransfer?: string;
}

export async function createAsset(input: CreateAssetInput, exec?: DbExecutor): Promise<AssetRow> {
  const driver = exec ?? getDbDriver();
  const id = input.id || nanoid();
  const ts = new Date().toISOString();
  // v12.427:来源标记在写入咽喉处推导,不在调用点逐个打标 —— 实测有五条写入路径
  // 绕过主流程(regenerate-shot / heal-shots / regenerate-shot-4k /
  // regenerate-asset-image / 构图草图),逐点打标必然漏。
  const data = applyProvenance(input.data ?? {}, {
    mediaUrls: input.mediaUrls, persistentUrl: input.persistentUrl,
  });
  await driver.run(
    `INSERT INTO project_assets (id, project_id, type, name, data, media_urls, persistent_url, shot_number, version, created_at, updated_at, video_transfer)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id, input.projectId, input.type, input.name,
      JSON.stringify(data), JSON.stringify(input.mediaUrls ?? []),
      input.persistentUrl ?? null, input.shotNumber ?? null, input.version ?? 1, ts, ts, input.videoTransfer ?? null,
    ],
  );
  const row = await getAsset(id, exec);
  if (!row) throw new Error('createAsset: 插入后读取失败');
  return row;
}

/** 更新资产 data / media_urls / persistent_url; bumpVersion 时 version+1. */
export async function updateAsset(
  id: string,
  patch: { data?: unknown; mediaUrls?: string[]; persistentUrl?: string | null; bumpVersion?: boolean },
): Promise<boolean> {
  const sets: string[] = [];
  const params: unknown[] = [];
  if (patch.data !== undefined) { sets.push('data = ?'); params.push(JSON.stringify(patch.data)); }
  if (patch.mediaUrls !== undefined) { sets.push('media_urls = ?'); params.push(JSON.stringify(patch.mediaUrls)); }
  if (patch.persistentUrl !== undefined) { sets.push('persistent_url = ?'); params.push(patch.persistentUrl); }
  if (patch.bumpVersion) sets.push('version = version + 1');
  if (sets.length === 0) return false;
  sets.push('updated_at = ?'); params.push(new Date().toISOString());
  params.push(id);
  const r = await getDbDriver().run(`UPDATE project_assets SET ${sets.join(', ')} WHERE id = ?`, params);
  return r.changes > 0;
}

/** v9.0.1: 带 project 守卫的 data 更新 (WHERE id AND project_id). */
export async function updateAssetDataInProject(id: string, projectId: string, data: unknown, expectedData?:string): Promise<boolean> {
  const r = await getDbDriver().run(
    'UPDATE project_assets SET data = ?, updated_at = ? WHERE id = ? AND project_id = ?' +
      (expectedData === undefined ? '' : ' AND data = ?'),
    [JSON.stringify(data), new Date().toISOString(), id, projectId, ...(expectedData===undefined?[]:[expectedData])],
  );
  return r.changes > 0;
}

/** v9.0.1: 按 (project, type, shot|name) 选中更新 media/persistent/data. 返回受影响行数. */
export async function updateAssetBySelector(
  projectId: string,
  sel: { type: string; shotNumber?: number | null; name?: string },
  patch: { videoTransfer?: string; mediaUrls?: string[]; persistentUrl?: string | null; data?: unknown; bumpVersion?: boolean },
  /** v12.303:可传入事务内的 executor —— upsert 要把「更新+插入」两步放进同一事务 */
  exec?: DbExecutor,
): Promise<number> {
  const sets: string[] = [];
  const params: unknown[] = [];
  if (patch.mediaUrls !== undefined) { sets.push('media_urls = ?'); params.push(JSON.stringify(patch.mediaUrls)); }
  if (patch.persistentUrl !== undefined) { sets.push('persistent_url = ?'); params.push(patch.persistentUrl); }
  if (patch.videoTransfer !== undefined) { sets.push('video_transfer = ?'); params.push(patch.videoTransfer); }
  if (patch.data !== undefined) { sets.push('data = ?'); params.push(JSON.stringify(patch.data)); }
  if (patch.bumpVersion) sets.push('version = version + 1');
  if (sets.length === 0) return 0;
  sets.push('updated_at = ?'); params.push(new Date().toISOString());
  let where = 'project_id = ? AND type = ?';
  params.push(projectId, sel.type);
  if (sel.shotNumber != null) { where += ' AND shot_number = ?'; params.push(sel.shotNumber); }
  else { where += ' AND name = ?'; params.push(sel.name); }
  const r = await (exec ?? getDbDriver()).run(`UPDATE project_assets SET ${sets.join(', ')} WHERE ${where}`, params);
  return r.changes;
}

/**
 * 读出选中行的 `data.provenance`(只读这一个字段,不整行反序列化给调用方)。
 * 命中多行时取第一行 —— 历史重复行的来源必然相同,取哪行都一样。
 */
async function readProvenanceBySelector(
  projectId: string,
  sel: { type: string; shotNumber?: number | null; name?: string },
  exec?: DbExecutor,
): Promise<string | null> {
  let where = 'project_id = ? AND type = ?';
  const params: unknown[] = [projectId, sel.type];
  if (sel.shotNumber != null) { where += ' AND shot_number = ?'; params.push(sel.shotNumber); }
  else { where += ' AND name = ?'; params.push(sel.name); }
  const row = await (exec ?? getDbDriver()).get<{ data: string | null }>(
    `SELECT data FROM project_assets WHERE ${where} LIMIT 1`, params);
  const raw = row?.data;
  if (!raw) return null;
  try {
    const d = JSON.parse(raw);
    return typeof d?.provenance === 'string' && d.provenance ? d.provenance : null;
  } catch { return null; }   // 坏数据不该让写入整个失败
}

function assetPatch(input: CreateAssetInput) {
  const patch: { videoTransfer?: string; data?: unknown; mediaUrls?: string[]; persistentUrl?: string | null; bumpVersion?: boolean } = {
    data: input.data ?? {},
    bumpVersion: true,
  };
  if (input.mediaUrls && input.mediaUrls.length > 0) patch.mediaUrls = input.mediaUrls;
  // v12.26.0(评审):透传 persistentUrl(原 upsert 更新路径漏传 → 重导/重生不更新持久 URL)
  if (input.persistentUrl !== undefined) patch.persistentUrl = input.persistentUrl;
  if (input.videoTransfer !== undefined) patch.videoTransfer = input.videoTransfer;
  return patch;
}

async function preserveSavedClip(input: CreateAssetInput, patch: ReturnType<typeof assetPatch>, tx: DbExecutor) {
  // A resumed pipeline can save the same completed clip again. Preserve its
  // durable copy even if the original download URL has expired.
  if (input.type === 'video' && input.videoTransfer && input.shotNumber != null) {
    const saved = await tx.get<{id:string}>(`SELECT id FROM project_assets
      WHERE project_id=? AND type='video' AND shot_number=? AND media_urls=?
        AND persistent_url IS NOT NULL AND video_transfer IS NOT NULL LIMIT 1`,
      [input.projectId, input.shotNumber, JSON.stringify(input.mediaUrls ?? [])]);
    if (saved) {
      delete patch.persistentUrl;
      delete patch.videoTransfer;
    }
  }
}

/**
 * v10.4.2: 幂等写 —— 按 (project, type, shot|name) 先更新,没命中再插入。
 * 流水线续跑/重跑时同一产物不再重复 INSERT(v10.4.1 已知限位:重跑资产 ×2)。
 * mediaUrls 仅在非空时参与更新 —— 渲染失败传 [] 不应抹掉已有的好 URL。
 * 命中多行(历史重复行)会被一并刷成同值,属自愈。返回 'created' | 'updated'。
 */
export async function upsertAsset(input: CreateAssetInput): Promise<'created' | 'updated'> {
  const sel = input.shotNumber != null
    ? { type: input.type, shotNumber: input.shotNumber }
    : { type: input.type, name: input.name };
  const patch = assetPatch(input);
  // 整个「先更新、没命中再插入」必须在**同一个事务**里,否则两步之间没有互斥。
  return getDbDriver().transaction(async (tx) => {
  // v12.427:data 是**整体覆盖写**。分镜要写两次(规划一次、渲染再一次),
  // 第二次是全新对象 —— 不把旧的 provenance 带过来,第一次打的「示意图」标记会被静默擦掉。
  // 但只在「本次没带新内容」时带:带了新内容就该按新 URL 重判,
  // 否则一镜真重生成功后仍会永远背着示意图标签。
  const prev = patch.mediaUrls === undefined && patch.persistentUrl === undefined
    ? await readProvenanceBySelector(input.projectId, sel, tx)
    : null;
  patch.data = applyProvenance(patch.data, {
    mediaUrls: patch.mediaUrls, persistentUrl: patch.persistentUrl, previousProvenance: prev,
  });
  await preserveSavedClip(input, patch, tx);
  const changes = await updateAssetBySelector(input.projectId, sel, patch, tx);
  if (changes > 0) return 'updated' as const;

  // ── v12.303:check-then-insert 竞态 ──────────────────────────────────────
  // 病根:上面「查到就更新、查不到就插入」两步之间没有任何互斥,表上也没有唯一约束。
  // pipeline job 被 requeue(心跳超时/手动重试)时两个 worker 会同时走到这里:
  // 两次 UPDATE 都命中 0 行 → 两次 INSERT 都成功 → **同一镜号出现两条资产行**。
  // 后果:render-loop 把 version 当 attempts 计数,取到错误行后 attempts 虚高;
  // export 与下游 `LIMIT 1` 子查询可能拿到旧行而不是最新产物。
  //
  // 修法:**把两步放进同一个事务**(驱动本来就有 transaction(),SQLite 走 BEGIN/COMMIT 同连接,
  // PG 从池里 checkout 单 client 全程跑)。另加冲突兜底,为将来可能的唯一约束留后路。
  //
  // ⚠️ 一开始我加的是「(project_id, type, shot_number) 部分唯一索引」—— **那是错的**,
  // 被测试当场抓住:voice-retake 的 take 历史**故意**为同一镜存多行(追加式历史),
  // 唯一索引会让「重录第二次」直接失败。同一张表上既有 upsert 语义又有 append 语义,
  // 用表级约束是选错了工具。
  try {
    await createAsset(input, tx);
    return 'created' as const;
  } catch (e) {
    // 若将来给某些 type 加了唯一约束,这里兜住冲突:说明另一方抢先插入了,改为更新它
    if (!isUniqueViolation(e)) throw e;
    const retried = await updateAssetBySelector(input.projectId, sel, patch, tx);
    if (retried > 0) return 'updated' as const;
    throw e;
  }
  });
}

// v12.306:判定收口到 lib/db-driver(series-repo 也要用),此处 re-export 保持既有引用不变
export { isUniqueViolation } from '../db-driver';

export async function deleteAsset(id: string): Promise<boolean> {
  const r = await getDbDriver().run(`DELETE FROM project_assets WHERE id = ?`, [id]);
  return r.changes > 0;
}

/** v9.0.1: 删除某 project 下某 type 的全部资产 (如 narration 重生前清空). 返回行数. */
export async function deleteAssetsByType(projectId: string, type: string, exec?: DbExecutor): Promise<number> {
  // v12.306:可传事务内 executor —— 「读-删-插」必须整体原子,否则并发提交会互相覆盖
  const r = await (exec ?? getDbDriver()).run(`DELETE FROM project_assets WHERE project_id = ? AND type = ?`, [projectId, type]);
  return r.changes;
}

/** v10.6.1: 按镜号置 stale —— 台账条目(服装/场景/道具)描述变更后,只失效受影响镜头. */
export async function setAssetsStaleByShots(
  projectId: string,
  types: string[],
  shotNumbers: number[],
  stale: boolean,
  exec?: DbExecutor,
): Promise<number> {
  if (types.length === 0 || shotNumbers.length === 0) return 0;
  const tph = types.map(() => '?').join(', ');
  const sph = shotNumbers.map(() => '?').join(', ');
  const r = await (exec ?? getDbDriver()).run(
    `UPDATE project_assets SET stale = ? WHERE project_id = ? AND type IN (${tph}) AND shot_number IN (${sph})`,
    [stale ? 1 : 0, projectId, ...types, ...shotNumbers],
  );
  return r.changes;
}

/** v9.0.1: 批量置 stale (rerun: 选中重跑环节的下游失效). */
export async function setAssetsStaleByTypes(projectId: string, types: string[], stale: boolean): Promise<number> {
  if (types.length === 0) return 0;
  const ph = types.map(() => '?').join(', ');
  const r = await getDbDriver().run(
    `UPDATE project_assets SET stale = ? WHERE project_id = ? AND type IN (${ph})`,
    [stale ? 1 : 0, projectId, ...types],
  );
  return r.changes;
}

export async function setAssetStale(id: string, projectId: string, stale: boolean): Promise<boolean> {
  const r = await getDbDriver().run(
    `UPDATE project_assets SET stale = ? WHERE id = ? AND project_id = ?`,
    [stale ? 1 : 0, id, projectId],
  );
  return r.changes > 0;
}

/** v9.0.1: 批量确认 (assets/confirm). */
export async function setAssetsConfirmedByTypes(projectId: string, types: string[]): Promise<number> {
  if (types.length === 0) return 0;
  const ph = types.map(() => '?').join(', ');
  const r = await getDbDriver().run(
    `UPDATE project_assets SET confirmed = 1, updated_at = ? WHERE project_id = ? AND type IN (${ph})`,
    [new Date().toISOString(), projectId, ...types],
  );
  return r.changes;
}

export async function setAssetConfirmed(id: string): Promise<boolean> {
  const r = await getDbDriver().run(
    `UPDATE project_assets SET confirmed = 1, updated_at = ? WHERE id = ?`,
    [new Date().toISOString(), id],
  );
  return r.changes > 0;
}

export async function countProjectAssets(projectId: string): Promise<number> {
  const r = await getDbDriver().get<{ c: number }>(
    `SELECT COUNT(*) AS c FROM project_assets WHERE project_id = ?`, [projectId],
  );
  return r?.c ?? 0;
}
