/**
 * 发布文案生成(v12.84.0)——成片配套的平台发布素材。
 *
 * 出片只是半程:发抖音/小红书还要标题、话题标签、封面题。本模块:
 *   - buildPublishCopyPrompt(纯函数):从 plan/script 组 LLM 提示
 *   - parsePublishCopy(纯函数):解析 + 截断 + 结构校验
 *   - 生成后必过《广告法》净化(标题/封面题是最容易踩线的位置)
 * LLM 走 callLLMWithFallback(主→MiniMax 兜底,与全链一致)。
 */
import { sanitizeAdCopy } from '@/lib/ad-compliance';
import { copyCharLimit, viewerLanguageRule } from '@/lib/project-language';
import type { TargetLanguage } from '@/lib/language-detect';

// issue #2:这里所有提示词和解析都按中文写的(「≤30 字」)。项目是别的语言时,提示词末尾追加「输出语言」要求、
// 解析时按 copyCharLimit 换算字数上限 —— 否则英文 / 俄文的钩子几乎条条超过 16 个字符、被当成不合规丢掉。
// 中文(或不传语言)时提示词和上限都和以前逐字相同。

export interface PublishCopy {
  titles: string[];      // 3 条候选标题(≤30 字)
  hashtags: string[];    // ≤8 个话题(不带 #)
  coverTitle: string;    // 封面大字(≤12 字)
}

export function buildPublishCopyPrompt(input: { idea?: string; genre?: string; synopsis?: string; dialogues?: string[]; language?: TargetLanguage | null }): { system: string; user: string } {
  const L = input.language;
  const system =
    '你是短视频运营。为一条竖屏广告成片写发布素材,严格只输出 JSON(不要 markdown):' +
    '{"titles":["3 条候选标题,每条≤30字,带钩子但不夸大"],"hashtags":["≤8 个话题词,不带#号"],"coverTitle":"封面大字≤12字"}' +
    '。禁止《广告法》违禁词(最/第一/顶级/根治等)。' +
    viewerLanguageRule(L, '标题、话题词、封面大字',
      `标题每条≤${copyCharLimit(30, L, 'text')} 个字符,话题词每个≤${copyCharLimit(16, L, 'text')} 个字符,封面大字≤${copyCharLimit(12, L, 'card')} 个字符(都含空格)`);
  const user =
    `创意:${(input.idea || '').slice(0, 300)}\n题材:${input.genre || ''}\n` +
    `梗概:${(input.synopsis || '').slice(0, 200)}\n台词摘录:${(input.dialogues || []).slice(0, 5).join(' / ').slice(0, 200)}`;
  return { system, user };
}

/**
 * v12.99.0 文案变体矩阵(对标 marketingskills Ad Creative:20+ 变体×3 形态)。
 * 短(信息流标题)×8 / 中(标题+正文)×8 / 长(种草长文)×4 = 20 条,全过合规净化。
 */
export interface CopyMatrix {
  short: string[];                                  // ≤20 字 ×8
  medium: Array<{ title: string; body: string }>;   // 标题≤20 + 正文≤60 ×8
  long: string[];                                   // ≤300 字种草文 ×4
}

export function buildCopyMatrixPrompt(input: { idea?: string; genre?: string; synopsis?: string; language?: TargetLanguage | null }): { system: string; user: string } {
  const L = input.language;
  const system =
    '你是电商投放文案。为一条竖屏广告写发布文案矩阵,严格只输出 JSON:' +
    '{"short":["8 条信息流短标题,每条≤20字,钩子各不同(痛点/好奇/数字/反差)"],' +
    '"medium":[{"title":"≤20字","body":"≤60字正文"} 共 8 条],' +
    '"long":["4 条小红书风种草长文,每条≤300字,口语化第一人称"]}' +
    '。禁止《广告法》违禁词(最/第一/顶级/根治等)。' +
    viewerLanguageRule(L, '全部短标题、标题、正文和长文',
      `短标题和标题每条≤${copyCharLimit(20, L, 'text')} 个字符,正文≤${copyCharLimit(60, L, 'text')} 个字符,长文≤${copyCharLimit(300, L, 'text')} 个字符(都含空格)`);
  const user = `创意:${(input.idea || '').slice(0, 300)}\n题材:${input.genre || ''}\n梗概:${(input.synopsis || '').slice(0, 200)}`;
  return { system, user };
}

export function parseCopyMatrix(raw: string, language?: TargetLanguage | null): CopyMatrix | null {
  let j: any;
  try { j = JSON.parse(raw); } catch {
    const m = (raw || '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    try { j = JSON.parse(m[0]); } catch { return null; }
  }
  if (!j || !Array.isArray(j.short)) return null;
  const clean = (s: unknown, max: number): string => sanitizeAdCopy(String(s ?? '').trim()).text.slice(0, max);
  const t20 = copyCharLimit(20, language, 'text');
  const short = j.short.map((t: unknown) => clean(t, t20)).filter(Boolean).slice(0, 8);
  const medium = (Array.isArray(j.medium) ? j.medium : [])
    .map((m: any) => ({ title: clean(m?.title, t20), body: clean(m?.body, copyCharLimit(60, language, 'text')) }))
    .filter((m: any) => m.title && m.body)
    .slice(0, 8);
  const long = (Array.isArray(j.long) ? j.long : []).map((t: unknown) => clean(t, copyCharLimit(300, language, 'text'))).filter(Boolean).slice(0, 4);
  if (short.length === 0) return null;
  return { short, medium, long };
}

/**
 * v12.86.0 Hook 创意生成(A/B 变体的弹药)。公式约束写进 prompt:
 * 痛点问句 / 反常识陈述 / 数字利益点,每条 ≤14 字(卡片上限 16 留余量)。
 */
export function buildHookIdeasPrompt(input: { idea?: string; genre?: string; synopsis?: string; language?: TargetLanguage | null }): { system: string; user: string } {
  const L = input.language;
  const system =
    '你是短视频投放操盘手。为一条竖屏广告写 5 条开场 Hook(头 2 秒的卡片大字),严格只输出 JSON:' +
    '{"hooks":["每条≤14字,优先痛点问句(带?),其次反常识陈述/数字利益点"]}' +
    '。禁止《广告法》违禁词,禁止换行。' +
    viewerLanguageRule(L, '每条 Hook', `每条≤${copyCharLimit(14, L, 'card')} 个字符(含空格)`);
  const user = `创意:${(input.idea || '').slice(0, 300)}\n题材:${input.genre || ''}\n梗概:${(input.synopsis || '').slice(0, 200)}`;
  return { system, user };
}

/** 解析 hooks:抠 JSON → 逐条净化 → 2-16 字/无换行过滤 → 去重 → ≤5 条。非法 → null。
 *  16 是片头卡一行放得下的中文字数;别的语言按 copyCharLimit(…, 'card') 换算(字母约 28 个)。 */
export function parseHookIdeas(raw: string, language?: TargetLanguage | null): string[] | null {
  let j: any;
  try { j = JSON.parse(raw); } catch {
    const m = (raw || '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    try { j = JSON.parse(m[0]); } catch { return null; }
  }
  if (!j || !Array.isArray(j.hooks)) return null;
  const seen = new Set<string>();
  const hooks = j.hooks
    .map((h: unknown) => sanitizeAdCopy(String(h ?? '').trim()).text)
    .filter((h: string) => h.length >= 2 && h.length <= copyCharLimit(16, language, 'card') && !/[\r\n]/.test(h))
    .filter((h: string) => (seen.has(h) ? false : (seen.add(h), true)))
    .slice(0, 5);
  return hooks.length > 0 ? hooks : null;
}

/** 解析 LLM 返回(容忍 markdown 包裹/杂文),结构校验 + 截断 + 合规净化。非法 → null。 */
export function parsePublishCopy(raw: string, language?: TargetLanguage | null): PublishCopy | null {
  let j: any;
  try { j = JSON.parse(raw); } catch {
    const m = (raw || '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    try { j = JSON.parse(m[0]); } catch { return null; }
  }
  if (!j || !Array.isArray(j.titles) || j.titles.length === 0) return null;
  const clean = (s: unknown, max: number): string => sanitizeAdCopy(String(s ?? '').trim()).text.slice(0, max);
  const titles = j.titles.map((t: unknown) => clean(t, copyCharLimit(30, language, 'text'))).filter(Boolean).slice(0, 3);
  const hashtags = (Array.isArray(j.hashtags) ? j.hashtags : [])
    .map((t: unknown) => clean(t, copyCharLimit(16, language, 'text')).replace(/^#/, ''))
    .filter(Boolean)
    .slice(0, 8);
  const coverTitle = clean(j.coverTitle, copyCharLimit(12, language, 'card'));
  if (titles.length === 0) return null;
  return { titles, hashtags, coverTitle };
}
