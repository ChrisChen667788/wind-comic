/**
 * lib/language-detect (v12.6.1 · #2;v12.134 扩展多语种 + 显式选择) — 目标语种检测 + 贯穿约束。
 *
 * 用户反馈:生成前要按输入语种限制语种(避免台词/旁白语种漂移或中英混杂)。
 * 自动检测只分 zh/en;issue #2 功能请求要「生成前显式选语言(俄/英等)」→ 加语种注册表 +
 * `normalizeLanguage`(把用户选的 code/别名归一)。LLM 能写多语,TTS(MiniMax 多语)覆盖主流语种;
 * 口型模型只有 zh/en 音素 → 其它语种 lipsync 退回 en 近似(诚实降级,见 ttsReliable/lipsync)。
 * visualPrompt 仍保持英文 —— 它喂视频引擎,不属「内容语种」。
 */
export type TargetLanguage = 'zh' | 'en' | 'ja' | 'ko' | 'es' | 'fr' | 'ru' | 'de' | 'pt';

interface LangMeta {
  ttsCode: string;          // TTS 语种码(MiniMax/OpenAI 兼容)
  lipsync: 'zh' | 'en' | 'none'; // 口型模型只有中/英音素;差异过大的语种标 none(v12.179:错口型比无口型更伤观感)
  enName: string;           // 英文名(注入 LLM 铁律用)
  nativeName: string;       // 母语名(UI 展示 + LLM 铁律用)
  ttsReliable: boolean;     // TTS 是否可靠出声(false → 只保证剧本/字幕,配音降级)
}

/** 支持的语种注册表(TTS 走 MiniMax 多语;口型 zh/en 原生、其余近似)。 */
export const SUPPORTED_LANGUAGES: Record<TargetLanguage, LangMeta> = {
  zh: { ttsCode: 'zh-CN', lipsync: 'zh', enName: 'Chinese', nativeName: '简体中文', ttsReliable: true },
  en: { ttsCode: 'en-US', lipsync: 'en', enName: 'English', nativeName: 'English', ttsReliable: true },
  ja: { ttsCode: 'ja-JP', lipsync: 'none', enName: 'Japanese', nativeName: '日本語', ttsReliable: true }, // v12.196:日语音素与英语差距不亚于韩俄,错口型比无口型更伤 → 与 ko/ru 同策略
  ko: { ttsCode: 'ko-KR', lipsync: 'none', enName: 'Korean', nativeName: '한국어', ttsReliable: true },
  es: { ttsCode: 'es-ES', lipsync: 'en', enName: 'Spanish', nativeName: 'Español', ttsReliable: true },
  fr: { ttsCode: 'fr-FR', lipsync: 'en', enName: 'French', nativeName: 'Français', ttsReliable: true },
  ru: { ttsCode: 'ru-RU', lipsync: 'none', enName: 'Russian', nativeName: 'Русский', ttsReliable: true },
  de: { ttsCode: 'de-DE', lipsync: 'en', enName: 'German', nativeName: 'Deutsch', ttsReliable: true },
  pt: { ttsCode: 'pt-BR', lipsync: 'en', enName: 'Portuguese', nativeName: 'Português', ttsReliable: true },
};

/**
 * 从一段文字判主语种:中文、英文、日文、韩文、俄文。
 *
 * 先分「东亚文字」和「字母文字」两大块(与 v12.6.1 起的判据相同:汉字、假名、谚文每个按 4 个字母算,
 * 多者胜;平局判东亚),再在块内细分:
 *   · 东亚:谚文不少于汉字加假名 → 韩文;假名占(假名 + 汉字)两成以上 → 日文;否则中文。
 *     两成这个线和剧本守门(lib/language-guard 的 textMatchesLanguage)判日文用的是同一个。
 *     假名只有「の」时不算日文(「真红の剑」「你の心」是中文里常见的装饰写法),再短的句子也一样。
 *     全是汉字、或只带「の」的日文句子分不出,只能判成中文(靠项目语言兜,见 lineLanguage)。
 *   · 字母:西里尔字母多于拉丁字母 → 俄文;否则英文。
 *     西班牙文、法文、德文、葡萄牙文和英文用的是同一套字母,这里分不出,都会判成英文 —— 要用户自己选。
 * 空、只有数字和标点 → 中文(漫剧的默认)。
 *
 * issue #2 第二部分之前这里只分中 / 英:俄文没有被计数(判成中文),日文和韩文被当成汉字(判成中文)。
 * 只含汉字和拉丁字母的文字,结果和那时逐例相同。
 */
export function detectLanguage(text: string | null | undefined): TargetLanguage {
  if (!text) return 'zh';
  const c = countScripts(text);
  const eastAsian = c.han + c.kana + c.hangul;
  const alphabet = c.latin + c.cyrillic;
  if (eastAsian === 0 && alphabet === 0) return 'zh';
  if (eastAsian * 4 >= alphabet) {
    if (c.hangul > 0 && c.hangul >= c.han + c.kana) return 'ko';
    if (c.kana > 0 && !kanaIsOnlyNo(text, c.kana) && c.kana / (c.kana + c.han) >= 0.2) return 'ja';
    return 'zh';
  }
  return c.cyrillic > c.latin ? 'ru' : 'en';
}

/** 这段文字里的假名是不是只有「の」。中文里拿它当「的」用很常见,单凭它不能说是日文。 */
export function kanaIsOnlyNo(text: string, kanaCount = countScripts(text).kana): boolean {
  return kanaCount > 0 && (text.match(/の/g) || []).length === kanaCount;
}

/**
 * 各类文字的字数。假名只算平假名和片假名本身,不算「・」(片假名中点)和「ー」(长音符):
 * 中文译名常用「・」隔开(汤姆・克鲁斯),「ー」也会出现在中文网络用语里,它们不说明这是日文。
 */
export function countScripts(text: string): { han: number; kana: number; hangul: number; latin: number; cyrillic: number } {
  const n = (re: RegExp) => (text.match(re) || []).length;
  return {
    han: n(/[\u4e00-\u9fff]/g),
    kana: n(/[\u3041-\u3096\u30a1-\u30fa]/g),
    hangul: n(/[\uac00-\ud7af]/g),
    latin: n(/[a-zA-Z]/g),
    cyrillic: n(/[\u0400-\u04ff]/g),
  };
}

/** 用户输入(code/别名/母语名)→ 规范语种。'auto'/空/不认识 → 回退到文本自动检测。 */
const LANG_ALIASES: Record<string, TargetLanguage> = {
  zh: 'zh', 'zh-cn': 'zh', 'zh-hans': 'zh', chinese: 'zh', mandarin: 'zh', 中文: 'zh', 简体中文: 'zh', 中文简体: 'zh',
  en: 'en', 'en-us': 'en', 'en-gb': 'en', english: 'en', 英文: 'en', 英语: 'en',
  ja: 'ja', jp: 'ja', 'ja-jp': 'ja', japanese: 'ja', 日本語: 'ja', 日语: 'ja', 日文: 'ja',
  ko: 'ko', 'ko-kr': 'ko', korean: 'ko', 한국어: 'ko', 韩语: 'ko', 韩文: 'ko',
  es: 'es', 'es-es': 'es', spanish: 'es', 'español': 'es', 西班牙语: 'es', 西语: 'es',
  fr: 'fr', 'fr-fr': 'fr', french: 'fr', 'français': 'fr', 法语: 'fr', 法文: 'fr',
  ru: 'ru', 'ru-ru': 'ru', russian: 'ru', 'русский': 'ru', 俄语: 'ru', 俄文: 'ru',
  de: 'de', 'de-de': 'de', german: 'de', deutsch: 'de', 德语: 'de', 德文: 'de',
  pt: 'pt', 'pt-br': 'pt', portuguese: 'pt', 'português': 'pt', 葡萄牙语: 'pt', 葡语: 'pt',
};

export function isSupportedLanguage(x: unknown): x is TargetLanguage {
  return typeof x === 'string' && x in SUPPORTED_LANGUAGES;
}

/** 用户给的语种(code / 别名 / 母语名)认不认得:认得 → 该语种;'auto' / 空 / 不认识 → null。 */
export function matchLanguage(input: string | null | undefined): TargetLanguage | null {
  const key = (input || '').trim().toLowerCase();
  if (!key || key === 'auto') return null;
  if (isSupportedLanguage(key)) return key;
  return LANG_ALIASES[key] ?? null;
}

/** 规范化用户选择:命中注册表/别名 → 该语种;'auto'/空/未知 → 按 fallbackText 自动检测。 */
export function normalizeLanguage(input: string | null | undefined, fallbackText?: string | null): TargetLanguage {
  return matchLanguage(input) ?? detectLanguage(fallbackText);
}

/** TTS 语种码(minimax / openai 兼容)。 */
export function ttsLangCode(lang: TargetLanguage): string {
  return SUPPORTED_LANGUAGES[lang]?.ttsCode ?? 'zh-CN';
}

/** 口型对齐语种码(仅 zh/en 音素;其余近似 en)。 */
export function lipsyncLangCode(lang: TargetLanguage): 'zh' | 'en' | 'none' {
  return SUPPORTED_LANGUAGES[lang]?.lipsync ?? 'zh';
}

/** TTS 是否可靠出声(false 时调用方应提示「配音降级/仅字幕」)。 */
export function ttsReliable(lang: TargetLanguage): boolean {
  return SUPPORTED_LANGUAGES[lang]?.ttsReliable ?? false;
}

export function languageDisplayName(lang: TargetLanguage): string {
  return SUPPORTED_LANGUAGES[lang]?.nativeName ?? '简体中文';
}

/** UI 下拉用:全部支持语种的展示列表(含母语名 + TTS 可靠标记)。 */
export function listSupportedLanguages(): Array<{ code: TargetLanguage; nativeName: string; enName: string; ttsReliable: boolean }> {
  return (Object.keys(SUPPORTED_LANGUAGES) as TargetLanguage[]).map((code) => ({
    code, nativeName: SUPPORTED_LANGUAGES[code].nativeName, enName: SUPPORTED_LANGUAGES[code].enName, ttsReliable: SUPPORTED_LANGUAGES[code].ttsReliable,
  }));
}

/** 注入 Writer prompt 的语种铁律块 —— 锁台词/旁白/场景描述语种,visualPrompt 仍英文。 */
export function buildLanguageDirective(lang: TargetLanguage): string {
  if (lang === 'zh') {
    return `

## 🌐 输出语种 = 简体中文(铁律)
所有 \`dialogue\` / 旁白 / \`sceneDescription\` / \`subtext\` / \`action\` / 屏幕文字必须用简体中文,**不要混入整句英文**。
例外:\`visualPrompt\` 仍用英文(喂视频引擎);\`beats[].action\`/\`camera\` 也用英文。`;
  }
  const meta = SUPPORTED_LANGUAGES[lang] ?? SUPPORTED_LANGUAGES.en;
  return `

## 🌐 OUTPUT LANGUAGE = ${meta.enName.toUpperCase()} (${meta.nativeName}) — hard rule
All \`dialogue\`, narration, \`sceneDescription\`, \`subtext\`, \`action\` and any on-screen text MUST be natural ${meta.enName} (${meta.nativeName}). Do NOT output Chinese or any other language in these fields.
Exception: \`visualPrompt\` and \`beats[].action\`/\`camera\` stay English (they feed the video engine).`;
}

/**
 * v12.196:按字符分布嗅探文本语种(SRT 烧录选字体用,零 LLM)。
 * 只认置信度高的三类非拉丁文种;分不清 → null(调用方保持原字体)。
 */
export function sniffTextLanguage(text: string | null | undefined): 'ja' | 'ko' | 'ru' | 'zh' | null {
  const t = (text || '').slice(0, 4000);
  if (!t.trim()) return null;
  const kana = (t.match(/[\u3040-\u30ff]/g) || []).length;
  const hangul = (t.match(/[\uac00-\ud7af]/g) || []).length;
  const cyr = (t.match(/[\u0400-\u04ff]/g) || []).length;
  const cjk = (t.match(/[\u4e00-\u9fff]/g) || []).length;
  if (kana >= 4) return 'ja';           // 有假名基本必是日语
  if (hangul >= 4) return 'ko';
  if (cyr >= 8) return 'ru';
  if (cjk >= 8) return 'zh';
  return null;
}
