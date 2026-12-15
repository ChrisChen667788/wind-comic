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
 * 列是空的(v13.26 之前建的项目、还没跑过 pg:migrate 的 PG 库)→ 按创意文字或这句台词的文字判;
 * 项目页会按台词给一个建议,用户点「采用」才写进来。
 */
import { countScripts, detectLanguage, isSupportedLanguage, kanaIsOnlyNo, matchLanguage, SUPPORTED_LANGUAGES, type TargetLanguage } from './language-detect';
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
 * 项目语言和这句文字对得上 → 用项目语言(按文字判分不出西 / 法 / 德 / 葡,全是汉字的日文句子也分不出)。
 * 对不上 → 这句多半是别的语言写的(翻译稿,或项目语言改过而剧本没有重写),按文字判;项目没记语言也按文字判。
 * 以下几种「对不上」其实还是项目语言,不按文字判:
 *   · 句子里有项目语言自己的文字,只是外文品牌名更长(「iPhone 17 Pro Max 来了」「iPhone 17 Pro Max уже здесь」);
 *   · 日文项目里全是汉字的一句(「東京駅前広場集合。」)按文字判是中文,但它更可能就是日文;
 *   · 西 / 法 / 德 / 葡文的一句按文字判都是「英文」(俄语不在内:俄语项目里整句拉丁字母的,就是外文)。
 */
export function lineLanguage(projectLanguage: TargetLanguage | null | undefined, text: string): TargetLanguage {
  if (!projectLanguage) return detectLanguage(text);
  if (textMatchesLanguage(text, projectLanguage) || hasOwnScript(text, projectLanguage)) return projectLanguage;
  const detected = detectLanguage(text);
  if (projectLanguage === 'ja' && detected === 'zh') return 'ja';
  if (detected === 'en' && !isFullWidthLanguage(projectLanguage) && projectLanguage !== 'ru') return projectLanguage;
  return detected;
}

/** 句子里有没有这种语言独有的文字。只对中、韩、俄有意义:日文另有例外,用拉丁字母的几种语言彼此分不出。 */
function hasOwnScript(text: string, lang: TargetLanguage): boolean {
  const c = countScripts(text);
  if (lang === 'zh') return c.han > 0 && c.hangul === 0 && (c.kana === 0 || kanaIsOnlyNo(text, c.kana));
  if (lang === 'ko') return c.hangul > 0;
  if (lang === 'ru') return c.cyrillic > 0;
  return false;
}

/**
 * 首次出片时,一句台词(已去掉括号里的音效、动作提示)送去配音的文字和语言。不该配音返回 null。
 *
 * 中文台词沿用主管线一直以来的规矩:夹着的英文单词去掉(三个字母以内的缩写保留),避免中英混读;
 * 中文项目里整句英文不配音。其他语言整句照念。
 * 原来这两条不看项目语言、对所有项目都用 —— 英语、俄语、韩语项目的台词没有汉字,首次出片一句配音都没有。
 */
export function voiceLineFor(projectLanguage: TargetLanguage, spoken: string): { text: string; language: TargetLanguage } | null {
  const language = lineLanguage(projectLanguage, spoken);
  if (language === 'zh' || (projectLanguage === 'zh' && language === 'en')) {
    if (countScripts(spoken).han === 0) return null;
    const text = spoken
      .replace(/[a-zA-Z]+/g, (word) => (word.length <= 3 ? word : ''))
      .replace(/\s{2,}/g, ' ')
      .trim();
    return text ? { text, language: 'zh' } : null;
  }
  return /[\p{L}\p{N}]/u.test(spoken) ? { text: spoken, language } : null;
}

/** 剧本里观众听到、看到的文字:每镜的台词和旁白。传解析后的剧本对象,形状不对返回空数组。 */
export function scriptLines(script: unknown): string[] {
  const shots = (script as { shots?: unknown } | null | undefined)?.shots;
  if (!Array.isArray(shots)) return [];
  return shots
    .flatMap((s: { dialogue?: unknown; narration?: unknown } | null) => [s?.dialogue, s?.narration])
    .filter((t): t is string => typeof t === 'string' && t.trim().length > 0);
}

/**
 * 主稿是什么语言。给 pickScriptAsset 判「要的是不是翻译稿」。
 *
 * 项目没记语言 → 沿用原来的假定(中文)。记了 → 一般就是它;但项目语言可以在界面上改,剧本不会跟着翻译,
 * 所以传了主稿台词、而台词明显是另一种语言时,以台词为准。不然把中文项目改成俄语、再出一份俄语多语版之后,
 * 「用俄语重新合成」会以为中文主稿就是俄语的,不去用刚出的 script-ru。
 */
export function primaryScriptLanguage(projectLanguage: TargetLanguage | null | undefined, mainLines: string[] = []): TargetLanguage {
  if (!projectLanguage) return 'zh';
  const seen = suggestLanguageFromLines(mainLines);
  if (!seen || textMatchesLanguage(mainLines.join('\n'), projectLanguage)) return projectLanguage;
  return seen.language;
}

/**
 * 重新合成重配音时,一句台词按什么语言配。
 *
 * 先定这次的语言:请求里指定了认得的语言 → 用它;没指定(空、auto、不认识的值)→ 项目语言;
 * 指定了但没有那一版翻译稿、退回了主稿 → 台词是主稿的,按项目语言(项目没记就还用指定的)。
 * 再逐句走 lineLanguage:台词明显是另一种语言时按台词的文字配,和整片配音、单句重录一样。
 * 原来这里只看上面那一步:项目语言改过、或退回主稿时,会用俄语嗓去念中文台词。
 */
export function recomposeLineLanguage(
  input: { requested?: unknown; projectLanguage?: TargetLanguage | null; scriptFellBack?: boolean },
  text: string,
): TargetLanguage {
  const wanted = typeof input.requested === 'string' ? matchLanguage(input.requested) : null;
  const base = wanted && !(input.scriptFellBack && input.projectLanguage) ? wanted : input.projectLanguage;
  return lineLanguage(base, text);
}

/**
 * 按剧本台词给一个建议语言(项目没记语言时,项目页拿它问用户「是不是这个」,用户确认才保存)。
 *
 * 不拿创意文字判:用户可以用中文写创意、手动选日文出片(owner 库里就有这样的老项目)。
 * 台词太少(字母和东亚文字合计不到 8 个)不给建议。判成英文时 confident = false:
 * 西班牙文、法文、德文、葡萄牙文也会判成英文,界面要提示用户自己确认。
 */
export function suggestLanguageFromLines(lines: string[]): { language: TargetLanguage; confident: boolean } | null {
  const text = (Array.isArray(lines) ? lines : []).filter((l) => typeof l === 'string').join('\n');
  const letters = (text.match(/[\u4e00-\u9fff\u3041-\u3096\u30a1-\u30fa\uac00-\ud7afa-zA-Z\u0400-\u04ff]/g) || []).length;
  if (letters < 8) return null;
  const language = detectLanguage(text);
  return { language, confident: language !== 'en' };
}

// ─── 给观众看的文案跟随项目语言(钩子、发布文案、分发包、拆集、剧本草稿) ──────────────────────

/** 中、日、韩一个字占一个全角宽;其余语言用字母,同样宽度放得下更多字符。 */
export function isFullWidthLanguage(lang: TargetLanguage | null | undefined): boolean {
  return !lang || lang === 'zh' || lang === 'ja' || lang === 'ko';
}

/**
 * 按中文字数定的上限,换成这种语言的字符数。
 *   card:要烧进画面的字(片头钩子卡、封面大字)—— 卡片不换行,按宽度算,字母约 1.75 倍;
 *   text:发到平台的文字(标题、正文)—— 按信息量算,字母约 2.5 倍。
 * 中日韩原样。没给语言 = 中文。
 */
export function copyCharLimit(base: number, lang: TargetLanguage | null | undefined, kind: 'card' | 'text'): number {
  if (isFullWidthLanguage(lang)) return base;
  return Math.round(base * (kind === 'card' ? 1.75 : 2.5));
}

/** 一镜台词最多多少个字符:中文 25 字(v2.x 起编剧的规矩),字母文字按信息量换算。 */
export function dialogueCharLimit(lang: TargetLanguage | null | undefined): number {
  return copyCharLimit(25, lang, 'text');
}

/**
 * 编剧提示词里的台词长度按「字」写(不超过 25 字、20 字、15 字)。写字母文字时把它换成字符数说清楚 ——
 * 不说的话,模型要么当成 25 个字母(四五个词的电报体),要么当成 25 个词(一镜念不完)。中日韩返回空串。
 */
export function dialogueLengthNote(lang: TargetLanguage | null | undefined): string {
  if (isFullWidthLanguage(lang)) return '';
  const limit = dialogueCharLimit(lang);
  return `\nDialogue length: the 字 limits above count Chinese characters. In ${SUPPORTED_LANGUAGES[lang!].enName}, keep each shot's \`dialogue\` within about ${limit} characters including spaces (roughly ${Math.round(limit / 6)} words), and write complete, natural sentences.`;
}

/**
 * 追加在文案提示词末尾的「输出语言」要求。中文(或没给语言)返回空串 —— 中文项目的提示词逐字不变。
 * what:这次要写的是哪些东西(「标题、话题词、封面大字」),limits:按语言换算后的字数要求(可空)。
 */
export function viewerLanguageRule(lang: TargetLanguage | null | undefined, what: string, limits?: string): string {
  if (!lang || lang === 'zh') return '';
  const meta = SUPPORTED_LANGUAGES[lang];
  return `\n\n══ 输出语言 ══\n${what}一律用 ${meta.enName}(${meta.nativeName})写,不要写成中文,也不要中外混写。` +
    (limits ? `\n上面按「字」给的长度要求换成:${limits}。` : '');
}

/**
 * 剧本润色的语言要求:润色是改写已有的文字,不能顺手翻译。
 *   · 知道语言(请求里显式给的、或从项目读到的)且不是中文 → 用那个语言写;
 *   · 不知道 → 按原文判:判成中文就不加(中文稿的提示词逐字不变);判成别的 → 要求保持原文语言,
 *     不点名是哪种(判成「英文」时也可能是西 / 法 / 德 / 葡文)。
 */
export function polishLanguageRule(known: TargetLanguage | null | undefined, sourceText: string): string {
  if (known) return viewerLanguageRule(known, '润色后的全部剧本文字(台词、旁白、场景描述)');
  if (detectLanguage(sourceText) === 'zh') return '';
  return '\n\n══ 输出语言 ══\n原文不是中文:润色后的全部剧本文字保持原文的语言,不要翻译成中文。体检意见照常用中文写给创作者。';
}
