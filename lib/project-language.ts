/**
 * 项目的剧本语言(issue #2)。
 *
 * 创建时选的语言原来只随那一次请求交给编排器,项目自己不记。于是创建之后:
 *   · 续跑和拉片复刻跳过导演环节,编排器手里没有原始创意,语言落到中文;
 *   · 重新合成重配音时,调用方不传语言就按中文发给配音引擎(广告工坊、自愈补拍、对话改片都不传);
 *   · 单镜配音、单句重录、项目解说按这句文字现判 —— 俄语、日语、韩语判成中文,西法德葡判成英文;
 *   · 整季生成用的是点按钮那一刻浏览器里的默认语言,和第 1 集选的无关。
 * 现在写进 `projects.script_language`,以上各处从这里取。
 *
 * 这一列记的是「这个项目出片用的语言」。界面语言是另一回事(hooks/useSettings 的 language),两者不共用存储。
 * 列是空的(这一版之前建的项目、还没跑过 pg:migrate 的 PG 库)→ 各处行为和以前一样。
 */
import { detectLanguage, isSupportedLanguage, matchLanguage, type TargetLanguage } from './language-detect';
import { textMatchesLanguage } from './language-guard';

/** `projects.script_language` 里的值 → 语种。空、不是字符串、不在支持列表里 → null(当作没记过)。 */
export function parseStoredLanguage(raw: unknown): TargetLanguage | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  return isSupportedLanguage(key) ? key : null;
}

export interface ProductionLanguage {
  language: TargetLanguage;
  /** requested = 这次请求里显式选的;project = 项目里记着的;detected = 按创意文字判的 */
  source: 'requested' | 'project' | 'detected';
}

/**
 * 这次出片用什么语言:这次显式选的 > 项目里记着的 > 按创意文字判。
 *
 * 和画幅同一个规矩(续跑 / 重跑没带画幅就沿用项目行):项目设置跨续跑、重跑不变,除非这次明说要换。
 * `ideaText` 传用户写的创意原文,不要带上系统追加的要求文字(那些是中文,会把短的英文创意压成中文)。
 */
export function resolveProductionLanguage(input: { requested?: unknown; stored?: unknown; ideaText: string }): ProductionLanguage {
  const requested = typeof input.requested === 'string' ? matchLanguage(input.requested) : null;
  if (requested) return { language: requested, source: 'requested' };
  const stored = parseStoredLanguage(input.stored);
  if (stored) return { language: stored, source: 'project' };
  return { language: detectLanguage(input.ideaText), source: 'detected' };
}

/**
 * 一句台词送去配音时按什么语言。
 *
 * 项目语言和这句文字对得上 → 用项目语言(按文字现判分不出俄 / 日 / 韩 / 西 / 法 / 德 / 葡)。
 * 对不上 → 这句多半来自翻译稿,仍按文字判(和以前一样);项目没记语言也按文字判。
 */
export function lineLanguage(projectLanguage: TargetLanguage | null | undefined, text: string): TargetLanguage {
  if (projectLanguage && textMatchesLanguage(text, projectLanguage)) return projectLanguage;
  return detectLanguage(text);
}

/** 主稿是什么语言:项目记了就是它;没记时沿用原来的假定(中文)。给 pickScriptAsset 判「要的是不是翻译稿」。 */
export function primaryScriptLanguage(projectLanguage: TargetLanguage | null | undefined): TargetLanguage {
  return projectLanguage ?? 'zh';
}

/**
 * 重新合成重配音时,配音按什么语言(交给 normalizeLanguage 的那个值)。
 *
 * 请求里指定了认得的语言、也拿到了那一版剧本 → 用请求的。
 * 请求没指定(空、auto、不认识的值)→ 项目语言。
 * 请求指定了语言但没有那一版翻译稿、退回了主稿 → 台词是主稿的语言,按项目语言配。
 * 项目没记语言时,以上两种情况都和以前一样:原样用请求的值,空就是中文。
 */
export function recomposeTtsLanguage(input: {
  requested?: unknown;
  projectLanguage?: TargetLanguage | null;
  scriptFellBack?: boolean;
}): string {
  const raw = typeof input.requested === 'string' ? input.requested.trim() : '';
  const wanted = matchLanguage(raw);
  if (wanted && !(input.scriptFellBack && input.projectLanguage)) return wanted;
  if (input.projectLanguage) return input.projectLanguage;
  return raw || 'zh';
}
