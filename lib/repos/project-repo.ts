/**
 * v4.2.2 — 项目仓库 (async, 走 DbDriver).
 *
 * PG 迁移分模块异步化第二个模块 (auth 之后). 项目读写全部经异步 DbDriver,
 * SQLite/PG 双驱动. 占位符统一 SQLite 风格 `?`, PG driver 自动翻 `$n`.
 *
 * 只覆盖 projects 表本体 (列表/详情/建/改状态/删); 关联资产表照后续模块迁.
 *
 * 单测: tests/v4-2-2-project-repo.test.ts.
 */

import { nanoid } from 'nanoid';
import { getDbDriver, type DbExecutor } from '../db-driver';

export interface ProjectRow {
  style_id?: string | null;
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  cover_urls: string | null;
  status: string;
  /** v10.6.0 项目级画幅('9:16' 竖屏优先;旧行 DEFAULT '16:9') */
  aspect: string;
  created_at: string;
  updated_at: string;
}

const COLS = 'id, user_id, title, description, cover_urls, status, aspect, created_at, updated_at';

export async function getProject(id: string): Promise<ProjectRow | null> {
  return getDbDriver().get<ProjectRow>(`SELECT ${COLS}, style_id FROM projects WHERE id = ?`, [id]);
}

/** 校验归属: 项目存在且属于该用户才返回. */
export async function getOwnedProject(id: string, userId: string): Promise<ProjectRow | null> {
  return getDbDriver().get<ProjectRow>(
    `SELECT ${COLS} FROM projects WHERE id = ? AND user_id = ?`,
    [id, userId],
  );
}

export async function listProjectsByUser(userId: string): Promise<ProjectRow[]> {
  return getDbDriver().query<ProjectRow>(
    `SELECT ${COLS} FROM projects WHERE user_id = ? ORDER BY updated_at DESC`,
    [userId],
  );
}

export interface CreateProjectInput {
  userId: string;
  title: string;
  description?: string;
  coverUrls?: string[];
  status?: string;
}

export async function createProject(input: CreateProjectInput, driver: DbExecutor = getDbDriver()): Promise<ProjectRow> {
  const id = 'proj-' + Date.now() + '-' + nanoid(6);
  const ts = new Date().toISOString();
  await driver.run(
    `INSERT INTO projects (id, user_id, title, description, cover_urls, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id, input.userId, input.title, input.description ?? null,
      JSON.stringify(input.coverUrls ?? []), input.status || 'draft', ts, ts,
    ],
  );
  const row = await driver.get<ProjectRow>(`SELECT ${COLS}, style_id FROM projects WHERE id = ?`, [id]);
  if (!row) throw new Error('createProject: 插入后读取失败');
  return row;
}

/** 改状态 (draft/active/...). 仅 owner. 返回是否改动. */
export async function updateProjectStatus(id: string, userId: string, status: string): Promise<boolean> {
  const r = await getDbDriver().run(
    `UPDATE projects SET status = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
    [status, new Date().toISOString(), id, userId],
  );
  return r.changes > 0;
}

/** 改标题/描述. 仅 owner. */
export async function updateProjectMeta(
  id: string,
  userId: string,
  patch: { title?: string; description?: string },
): Promise<boolean> {
  const sets: string[] = [];
  const params: unknown[] = [];
  if (patch.title !== undefined) { sets.push('title = ?'); params.push(patch.title); }
  if (patch.description !== undefined) { sets.push('description = ?'); params.push(patch.description); }
  if (sets.length === 0) return false;
  sets.push('updated_at = ?'); params.push(new Date().toISOString());
  params.push(id, userId);
  const r = await getDbDriver().run(
    `UPDATE projects SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`,
    params,
  );
  return r.changes > 0;
}

/** 删项目. 仅 owner. (关联资产由调用方/级联另处理). */
export async function deleteProject(id: string, userId: string): Promise<boolean> {
  return getDbDriver().transaction(async tx => {
    const owner = await tx.get<SeriesOwner>('SELECT user_id, series_id FROM projects WHERE id = ? AND user_id = ?', [id,userId]);
    if (!owner) return false;
    const r = await tx.run('DELETE FROM projects WHERE id = ? AND user_id = ?', [id, userId]);
    if (r.changes) {
      await tx.run('DELETE FROM project_job_inbox WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_video_controls WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_video_submissions WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_board_locks WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_frame_notes WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_screenings WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_client_versions WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_production_sources WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_product_views WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_fact_sheets WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_shot_origins WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_landmark_reviews WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_itineraries WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_climate_reviews WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_citations WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_filming_permits WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_work_positions WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_documentary_reviews WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_locations WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_brand_kits WHERE project_id=?', [id]);
      await tx.run('DELETE FROM project_asset_rights WHERE project_id=?', [id]);
      await tx.run('DELETE FROM series_caption_styles WHERE project_id=?', [id]);
      await clearSeriesFacts(tx,owner);
    }
    return r.changes > 0;
  });
}

type SeriesOwner = { user_id:string; series_id:string | null };
async function clearSeriesFacts(tx:DbExecutor, owner:SeriesOwner) {
  if (!owner.series_id) return;
  const pair=[owner.user_id,owner.series_id];
  await tx.run('DELETE FROM series_facts WHERE user_id=? AND series_id=? AND NOT EXISTS (SELECT 1 FROM projects WHERE user_id=? AND series_id=?)', [...pair,...pair]);
  await tx.run('DELETE FROM series_looks WHERE user_id=? AND series_id=? AND NOT EXISTS (SELECT 1 FROM projects WHERE user_id=? AND series_id=?)', [...pair,...pair]);
  await tx.run('DELETE FROM series_caption_styles WHERE user_id=? AND series_id=? AND NOT EXISTS (SELECT 1 FROM projects WHERE user_id=? AND series_id=?)', [...pair,...pair]);
  await tx.run('DELETE FROM series_pilots WHERE user_id=? AND series_id=? AND NOT EXISTS (SELECT 1 FROM projects WHERE user_id=? AND series_id=?)', [...pair,...pair]);
}

/** v11.2.0: 项目级联表(删项目时一并清空,事务内执行)。 */
const PROJECT_CHILD_TABLES = [
  'project_video_controls', 'project_video_submissions',
  'project_board_locks', 'project_shot_origins', 'project_landmark_reviews', 'project_itineraries', 'project_climate_reviews', 'project_citations', 'project_filming_permits', 'project_work_positions', 'project_documentary_reviews', 'project_locations', 'project_asset_rights', 'project_brand_kits', 'project_fact_sheets', 'project_client_versions', 'project_production_sources', 'project_product_views', 'project_screenings', 'project_frame_notes', 'project_media_index',
  'project_assets', 'project_quality_scores', 'shot_vision_audits', 'cost_log',
  'api_usage_events', 'generations', 'chat_messages', 'comments', 'notifications',
  'project_review_status', 'project_track_edits', 'series_caption_styles', 'project_share_tokens',
  'project_collaborators', 'pipeline_reruns', 'pipeline_jobs',
  'project_locked_characters', // v12.2.5 锁脸角色归一表
  'publish_records',           // v12.3.1 发布记录
  'scheduled_publishes',       // v12.3.3 定时发布
];

/**
 * v11.2.0: 级联删除项目 —— 事务内清 15 张子表 + projects 行。
 * userId 给定时按属主守卫(不是你的项目不删,返回 false);省略 = 管理/清理路径无守卫。
 * 返回是否删到 projects 行。
 */
export async function deleteProjectCascade(id: string, userId?: string): Promise<boolean> {
  return getDbDriver().transaction(async (tx) => {
    const owner = await tx.get<SeriesOwner>('SELECT user_id, series_id FROM projects WHERE id = ?', [id]);
    if (userId && owner?.user_id !== userId) return false;
    for (const t of PROJECT_CHILD_TABLES) {
      await tx.run(`DELETE FROM ${t} WHERE project_id = ?`, [id]);
    }
    const r = await tx.run('DELETE FROM projects WHERE id = ?', [id]);
    if (r.changes && owner) await clearSeriesFacts(tx,owner);
    return r.changes > 0;
  });
}

/** v11.2.0: 归档/恢复(下架 = status 'archived';恢复 = 'completed')。属主守卫。 */
export async function setProjectArchived(id: string, userId: string, archived: boolean): Promise<boolean> {
  const r = await getDbDriver().run(
    `UPDATE projects SET status = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
    [archived ? 'archived' : 'completed', new Date().toISOString(), id, userId],
  );
  return r.changes > 0;
}

// ─── v9.0.2: 创作管线 / 无 ACL 的按 id 写 (create-stream / cameo / share 复用) ──
// 这些路由是 demo-friendly 不强制归属, 按 id 直接写 (与现状一致, 不引 owner 守卫)。

/** v9.0.2: 创作管线建项目 — 客户端给定 id + 创作列 (style/primary cameo/locked chars). */
export interface InsertProjectFullInput {
  id: string;
  userId: string;
  title: string;
  description?: string;
  coverUrls?: string[];
  status?: string;
  styleId?: string | null;
  /** v10.6.0 项目级画幅 */
  aspect?: string;
  primaryCharacterRef?: string | null;
  /** 锁定角色数组 (repo 负责 JSON 序列化). */
  lockedCharacters?: unknown[];
  /** issue #2 剧本语言(语种码);不传 = 不记 */
  language?: string | null;
}

export async function insertProjectFull(input: InsertProjectFullInput): Promise<ProjectRow> {
  const driver = getDbDriver();
  const ts = new Date().toISOString();
  await driver.run(
    `INSERT INTO projects (id, user_id, title, description, cover_urls, status, aspect, style_id, primary_character_ref, locked_characters, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.id, input.userId, input.title, input.description ?? null,
      JSON.stringify(input.coverUrls ?? []), input.status || 'active',
      input.aspect || '16:9', // v10.6.0 项目级画幅
      input.styleId ?? null, input.primaryCharacterRef ?? null,
      JSON.stringify(input.lockedCharacters ?? []), ts, ts,
    ],
  );
  const row = await getProject(input.id);
  if (!row) throw new Error('insertProjectFull: 插入后读取失败');
  await recordProjectLanguage(input.id, input.language); // issue #2:单独一条 UPDATE(理由见 getProjectLanguage 上方),写不进去不拦创建
  await upsertLockedCharacters(input.id, input.lockedCharacters as any[]); // v12.2.5 双写归一表
  return row;
}

// ─── issue #2: 项目的剧本语言(projects.script_language) ─────────────────────────────
// 单独读写,不进 COLS / INSERT:PostgreSQL 部署升级后要重跑一次 `npm run pg:migrate` 才有这一列,
// 没跑的库上把它写进每条 SELECT / INSERT 会让项目列表和创建一起坏掉。分开之后,那样的库只是不记语言、
// 行为和升级前一样,并在日志里说一次该跑迁移。

/** 这个错是不是「库里没有这一列」(SQLite: no such column / has no column named;PG: 42703 does not exist)。 */
export function isMissingColumnError(e: unknown, column: string): boolean {
  const msg = e instanceof Error ? e.message : String(e ?? '');
  if (!msg.includes(column)) return false;
  return /no such column|has no column named|does not exist/i.test(msg);
}

let warnedNoLanguageColumn = false;
/** 让那行「该跑迁移」的日志能再打一次。只给测试用:重置模块会换一个测试库,不能靠它。 */
export function resetLanguageColumnWarning(): void { warnedNoLanguageColumn = false; }
function languageColumnMissing(e: unknown): boolean {
  if (!isMissingColumnError(e, 'script_language')) return false;
  if (!warnedNoLanguageColumn) {
    warnedNoLanguageColumn = true;
    console.warn('[DB] projects 表没有 script_language 列,项目的剧本语言不会被记住 —— PostgreSQL 部署请重跑一次 `npm run pg:migrate`(可重复执行)');
  }
  return true;
}

/** 跑一条碰 script_language 列的语句;库里没有这一列 → 返回 fallback(别的错照抛)。 */
export async function withLanguageColumn<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (languageColumnMissing(e)) return fallback;
    throw e;
  }
}

/** 项目记着的剧本语言(原样返回列里的值,用 lib/project-language 的 parseStoredLanguage 解析)。没记 / 没有这一列 → null。 */
export async function getProjectLanguage(id: string): Promise<string | null> {
  return withLanguageColumn(async () => {
    const row = await getDbDriver().get<{ script_language: string | null }>('SELECT script_language FROM projects WHERE id = ?', [id]);
    return row?.script_language ?? null;
  }, null);
}

/** 记下项目的剧本语言。没有这一列(见上)→ 返回 false,不抛。 */
export async function setProjectLanguage(id: string, language: string | null): Promise<boolean> {
  return withLanguageColumn(async () => {
    const r = await getDbDriver().run('UPDATE projects SET script_language = ? WHERE id = ?', [language, id]);
    return r.changes > 0;
  }, false);
}

/**
 * 尽力记下项目的剧本语言:写不进去只留一行日志,不抛;没给语言就什么都不做。
 *
 * 建项目、建系列的后续集、创建管线重跑,都是在项目行已经落库之后才记语言。语言是项目设置,
 * 这一步出错(库瞬时连不上之类)不该让建项目、建系列或这次出片跟着失败 —— 下一次创建或续跑会再记一遍。
 * 三处都走这里,免得各写各的兜底、漏掉一处。要知道写没写成的调用方用 setProjectLanguage。
 */
export async function recordProjectLanguage(id: string, language: string | null | undefined): Promise<boolean> {
  if (!language) return false;
  try {
    return await setProjectLanguage(id, language);
  } catch (e) {
    console.warn(`[DB] script_language write failed for ${id}:`, e instanceof Error ? e.message : e);
    return false;
  }
}

/** v9.0.2: 允许 updateProjectById 写的列白名单 (挡 key 注入; JSON 列由调用方先 stringify). */
const PROJECT_UPDATABLE_COLS = new Set([
  'title', 'description', 'cover_urls', 'status', 'aspect',
  'style_id', 'primary_character_ref', 'locked_characters',
  'director_notes', 'script_data',
  // v9.0.2b: 轻量共享链接
  'share_token', 'share_created_at',
]);

/**
 * v9.0.2: 按 id 更新项目列 (无 owner 守卫, 给创作管线/cameo 用).
 * patch 用 snake_case 列名 → 值 (string|null, JSON 列调用方已 stringify); 自动带 updated_at.
 * 传 undefined 的键跳过; 空 patch 返回 false. 非白名单列抛错.
 */
export async function updateProjectById(
  id: string,
  patch: Record<string, string | null | undefined>,
): Promise<boolean> {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [col, val] of Object.entries(patch)) {
    if (val === undefined) continue;
    if (!PROJECT_UPDATABLE_COLS.has(col)) throw new Error(`updateProjectById: 不允许更新列 ${col}`);
    sets.push(`${col} = ?`);
    params.push(val);
  }
  if (sets.length === 0) return false;
  sets.push('updated_at = ?');
  params.push(new Date().toISOString());
  params.push(id);
  const r = await getDbDriver().run(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`, params);
  return r.changes > 0;
}

// ─── v12.2.5 (阶段二十一 B): 锁脸角色归一表(projects.locked_characters JSON 的索引镜像)──

export interface LockedCharRow { projectId: string; characterName: string; imageUrl: string; cw: number; role: string }

/**
 * 把项目的锁脸角色重写进归一表(幂等:先删本项目旧行再批量插)。JSON blob 仍是读源,这里只为索引查。
 * 容错:脏数据(缺 name)跳过;事务内原子。空列表 = 清空该项目的归一行。
 */
export async function upsertLockedCharacters(projectId: string, chars: any[] | undefined): Promise<void> {
  if (!projectId) return;
  const list = Array.isArray(chars) ? chars : [];
  const ts = new Date().toISOString();
  // 同项目内按归一名去重(UNIQUE(project_id, character_name) 守卫,最后一个胜)
  const seen = new Map<string, { name: string; imageUrl: string; cw: number; role: string }>();
  for (const c of list) {
    const name = typeof c?.name === 'string' ? c.name.trim() : '';
    if (!name) continue;
    seen.set(name, {
      name,
      imageUrl: typeof c?.imageUrl === 'string' ? c.imageUrl : '',
      cw: Number.isFinite(c?.cw) ? Math.round(c.cw) : 100,
      role: typeof c?.role === 'string' ? c.role : 'lead',
    });
  }
  await getDbDriver().transaction(async (tx) => {
    await tx.run('DELETE FROM project_locked_characters WHERE project_id = ?', [projectId]);
    for (const c of seen.values()) {
      await tx.run(
        'INSERT INTO project_locked_characters (id, project_id, character_name, image_url, cw, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [nanoid(), projectId, c.name, c.imageUrl, c.cw, c.role, ts],
      );
    }
  });
}

/** 「哪些项目用过角色 X」—— 索引查(idx_plc_character_name),按名精确。返回去重项目维度。 */
export async function getLockedCharactersByName(characterName: string): Promise<LockedCharRow[]> {
  const name = (characterName || '').trim();
  if (!name) return [];
  const rows = await getDbDriver().query<{ project_id: string; character_name: string; image_url: string; cw: number; role: string }>(
    'SELECT project_id, character_name, image_url, cw, role FROM project_locked_characters WHERE character_name = ?',
    [name],
  );
  return rows.map((r) => ({ projectId: r.project_id, characterName: r.character_name, imageUrl: r.image_url, cw: r.cw, role: r.role }));
}
