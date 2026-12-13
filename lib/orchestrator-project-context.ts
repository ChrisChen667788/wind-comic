/**
 * 项目上下文贯通(v12.132.0,issue #2 Bug B 修复的公共件)。
 *
 * 病根:多个「单镜重生 / 补拍」入口各自 `SELECT style_id` 贯通画风,却都漏了角色参考
 * (`primary_character_ref` / `locked_characters`)—— 于是重生的图/视频拿不到主体参考,
 * 角色 DNA(如「戴紫色棒球帽的毛绒怪物」)丢失。把「解析 + 贯通」抽成一处,各入口统一调用,
 * 杜绝再漏。解析为纯函数可测;应用为薄封装(注入 orchestrator 的 setter)。
 *
 * v12.467:画幅(`projects.aspect`)也走这里。此前只有整片管线(lib/create-pipeline)调 setAspect,
 * 单镜重生 / 自愈补拍 / 片段重拍的编排器停在默认 16:9 —— 9:16 项目重生出来是横屏片。
 *
 * issue #2:剧本语言(`projects.script_language`)也走这里。这几条入口现在只重出画面、用不到语言,
 * 但新建的编排器不设语言就会按空创意判成中文 —— 哪天它们开始出台词或配音,拿到的就是错的。
 */

import { parseRequestedAspect, type VideoAspect } from './video-aspect';
import { parseStoredLanguage } from './project-language';
import type { TargetLanguage } from './language-detect';

export interface ProjectContextRow {
  style_id?: string | null;
  primary_character_ref?: string | null;
  locked_characters?: string | null; // JSON 字符串
  aspect?: string | null;
  script_language?: string | null;
}

export interface ProjectContext {
  styleId?: string;
  primaryRef?: string;
  lockedCharacters: Array<{ name: string; role: string; cw: number; imageUrl: string; traits?: unknown; refs?: Array<{ role: string; url: string }> }>;
  aspect?: string;
  language?: TargetLanguage;
}

/** 供各重生入口统一取列的 SELECT(列名与 projects 表一致)。 */
export const PROJECT_CONTEXT_COLUMNS = 'style_id, primary_character_ref, locked_characters, aspect, script_language';

/**
 * 项目画幅 → 出片画幅。v12.468 起直接复用 `parseRequestedAspect`(与 orchestrator.setAspect 同一个函数,
 * 全仓只此一份判据):引擎出不了的比例(旧库里的 2.35:1 等)按横竖就近归到 16:9 / 9:16 / 1:1,
 * 不是 `W:H` 形式的(空串、非字符串)返回 undefined、不贯通。
 * 修前这里只认 `数字:数字`,2.35:1 项目会被当成「没设」,和 setAspect 各说各的。
 */
export function parseProjectAspect(raw: unknown): VideoAspect | undefined {
  return parseRequestedAspect(raw) ?? undefined;
}

/** 纯函数:projects 行 → 上下文;locked_characters 容错解析(非法 JSON → 空数组)。 */
export function parseProjectContext(row: ProjectContextRow | undefined | null): ProjectContext {
  const out: ProjectContext = { lockedCharacters: [] };
  if (!row) return out;
  if (row.style_id) out.styleId = row.style_id;
  if (row.primary_character_ref) out.primaryRef = row.primary_character_ref;
  if (row.locked_characters) {
    try {
      const l = JSON.parse(row.locked_characters);
      if (Array.isArray(l)) out.lockedCharacters = l;
    } catch { /* 非法 JSON → 保持空数组 */ }
  }
  const aspect = parseProjectAspect(row.aspect);
  if (aspect) out.aspect = aspect;
  const language = parseStoredLanguage(row.script_language);
  if (language) out.language = language;
  return out;
}

/** 最小 orchestrator 接口(只需几个贯通 setter),避免引入重型依赖/循环引用。 */
export interface OrchestratorContextSink {
  setUserStyle(style: string): void;
  setPrimaryCharacterRef(url: string): void;
  setLockedCharacters(arr: ProjectContext['lockedCharacters']): void;
  setAspect(aspect: string): void;
  setTargetLanguage(lang: TargetLanguage): void;
}

/** 把项目上下文(画风 + 角色参考 + 画幅 + 剧本语言)贯通进 orchestrator。返回实际贯通了哪些(便于日志)。 */
export function applyProjectContext(orchestrator: OrchestratorContextSink, ctx: ProjectContext): { style: boolean; primaryRef: boolean; locked: number; aspect: string | null; language: TargetLanguage | null } {
  const applied = { style: false, primaryRef: false, locked: 0, aspect: null as string | null, language: null as TargetLanguage | null };
  if (ctx.styleId) { orchestrator.setUserStyle(ctx.styleId); applied.style = true; }
  if (ctx.primaryRef) { orchestrator.setPrimaryCharacterRef(ctx.primaryRef); applied.primaryRef = true; }
  if (ctx.lockedCharacters.length > 0) { orchestrator.setLockedCharacters(ctx.lockedCharacters); applied.locked = ctx.lockedCharacters.length; }
  if (ctx.aspect) { orchestrator.setAspect(ctx.aspect); applied.aspect = ctx.aspect; }
  if (ctx.language) { orchestrator.setTargetLanguage(ctx.language); applied.language = ctx.language; }
  return applied;
}
