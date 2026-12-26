/**
 * 结构化片尾卡(v12.50.0)。
 *
 * 病根:广告/商业片的收尾「产品卡 / 卖点 / CTA」此前由视频模型在画面里渲染文字 ——
 * minimax/Hailuo 对 CJK 文字渲染力差 + 对 "no text" 负向**软忽略**,结果烤出一片乱码英文
 * (实测精华水广告结尾 "Comamsale El Idolata..." + broken-English tagline)。纯 prompt 无法
 * 100% 杜绝。**根治法**:CTA 文字永远走后期烧录(开源 CJK 字体,确定性、零乱码),
 * 拼一张干净片尾卡到成片末尾,模型只负责画面、不负责认字。
 *
 * 本模块只产**版式 + ASS 文本 + ffmpeg filter 串**(纯函数,可单测);真正跑 ffmpeg、写文件在
 * video-composer.attachTextCard。文字先按画面宽度折行、缩字号(lib/text-fit),再由 libass 画(lib/ass-text)。
 */
import type { TargetLanguage } from './language-detect';
import { fitTitle } from './text-fit';
import { assFilter, blockHeight, buildTextAss, type TextBlock, type TextFont } from './ass-text';

export interface EndCardText {
  title?: string;     // 主标语(大字,1-2 行),如「下一个发光的\n会是你吗?」
  slogan?: string;    // 副标(小字,产品线/品牌),如「熬夜肌救星 · 抗老精华水」
  durationSec?: number; // 片尾卡时长,默认 3.2s
}

/** 广告/宣传/带货等商业题材信号(用原始创意判,决定主管线是否自动加结构化片尾卡)。 */
export function isCommercialIdea(idea: string): boolean {
  return /广告片?|宣传片|宣传短片|promo|commercial|tvc|带货|种草|品牌片|新品发布|产品宣传|营销短片/i.test(idea || '');
}

/**
 * v12.57.0 商业广告 Director 硬锚点。
 * 病根:健康的 Director(sonnet-4)也会把「高级感/冷色调/琥珀/铜」等词过度风格化成「现代古装融合风」
 * —— 实测冷萃咖啡广告跑成 genre=古装职业 + 汉服宫廷。商业题材强制当代现实主义、明令禁古装/年代戏/奇幻。
 * 注入 Director userPrompt(非脚本改编时),不动 system 模板 → 零回归。
 */
/** CTA 信号词(末镜台词有这些即认为已有号召)。 */
const CTA_SIGNAL_RE = /点击|下单|入手|试试|别错过|抢|购|链接|评论区|关注|了解一下|来一|你吗[?？]|会是你|等什么|冲鸭?|安排/;
// v12.118:英文 CTA 信号词(TikTok/Shorts 常用号召)
const CTA_SIGNAL_EN_RE = /\b(tap|click|shop now|order now|grab (yours|it)|don'?t miss|try it|check (it |them )?out|get yours|link (in bio|below)|follow (us|for)|dm us)\b/i;

const LOCAL_CTA: Record<Exclude<TargetLanguage, 'zh' | 'en'>, [RegExp, string]> = {
  ja: [/お試し|試して|ご注文|チェックして|詳しくは|今すぐ|フォロー/, 'ぜひお試しください。'],
  ko: [/체험해|확인해|주문하|구매하|팔로우|만나보세요|사용해 보/, '지금 바로 만나보세요.'],
  ru: [/попробуй|закажи|купить|перейди|подпиши|узнайте больше/iu, 'Попробуйте сами!'],
  es: [/pruéba|prueba ahora|compra ahora|haz clic|descúbre|pide ahora/iu, '¡Pruébalo hoy!'],
  fr: [/essayez|commandez|cliquez|découvrez|achetez/iu, 'Essayez dès maintenant !'],
  de: [/probier|jetzt kaufen|bestell|entdecke|klick/iu, 'Probieren Sie es selbst aus!'],
  pt: [/experimente|compre agora|peça agora|saiba mais|clique|confira/iu, 'Experimente hoje mesmo!'],
};

/**
 * v12.72.0 商业片 CTA 收尾保障。末 2 镜台词都无 CTA 信号 → 给末镜补一句确定性 CTA
 * (有台词则追加、无台词则填入;广告法安全用语)。返回 added 供记账。纯函数可测。
 */
export function ensureCtaEnding(
  shots: Array<{ dialogue?: string }>,
  productHint?: string,
  lang: TargetLanguage = 'zh',
): { added: boolean; cta?: string } {
  if (!shots || shots.length === 0) return { added: false };
  const tail = shots.slice(-2);
  if (tail.some((s) => s?.dialogue && (CTA_SIGNAL_RE.test(s.dialogue) || CTA_SIGNAL_EN_RE.test(s.dialogue)))) return { added: false };
  const hint = (productHint || '').trim().slice(0, lang === 'zh' ? 12 : 24);
  const local = lang === 'zh' || lang === 'en' ? null : LOCAL_CTA[lang];
  if (local && tail.some(s => local[0].test(s?.dialogue || ''))) return { added: false };
  const cta = local?.[1] ?? (lang === 'en'
    ? (hint ? `Love it? Try ${hint} — your turn to be surprised.` : 'Love it? Tap the link and see for yourself.')
    : (hint ? `心动就试试${hint},下一个惊喜是你。` : '心动不如行动,来试试,下一个惊喜是你。'));
  const last = shots[shots.length - 1];
  const prev = (last.dialogue || '').trim();
  if (prev.endsWith(cta)) return { added: false };
  const cjk = lang === 'zh' || lang === 'ja';
  const stop = /[.!?。！？…]$/.test(prev) ? '' : cjk ? '。' : '.';
  last.dialogue = prev ? prev + stop + (cjk ? '' : ' ') + cta : cta;
  return { added: true, cta };
}

/** 商业 plan 违禁检测词(古装/年代 + 3D 渲染)。 */
const PLAN_ANCIENT_RE = /古装|古风|古代|历史剧|戏曲|汉服|宫廷|宫殿|王朝|朝廷|武侠|玄幻|仙侠|ancient|hanfu|imperial|dynasty|period drama|historical/i;
const PLAN_3D_RE = /octane|3d render|unreal engine|\bcgi\b|cartoon|anime|illustration|stylized render|render quality/i;

/**
 * v12.64.0 商业 plan 确定性净化(锚点的「硬保险」)。
 * 锚点(v12.57/58)是软约束,LLM 仍可能违反(尤其兜底模型)。本函数零 LLM、零延迟地
 * 兜住关键字段:genre 含古装 → 改「现代商业」;style/styleKeywords 含古装或 3D 渲染词 →
 * 剔除违禁 token 并补 photoreal 锚。返回 changed 供调用方同步内部状态/告警。纯函数可测。
 */
export function sanitizeCommercialPlan(plan: {
  genre?: string; style?: string; styleKeywords?: string;
}): { changed: boolean; fixes: string[] } {
  const fixes: string[] = [];
  if (plan.genre && PLAN_ANCIENT_RE.test(plan.genre)) {
    plan.genre = '现代商业';
    fixes.push('genre→现代商业');
  }
  for (const key of ['style', 'styleKeywords'] as const) {
    const v = plan[key];
    if (!v) continue;
    if (PLAN_ANCIENT_RE.test(v) || PLAN_3D_RE.test(v)) {
      const cleaned = v
        .split(/[,，、;；]/)
        .map((t) => t.trim())
        .filter((t) => t && !PLAN_ANCIENT_RE.test(t) && !PLAN_3D_RE.test(t))
        .join(', ');
      plan[key] = key === 'styleKeywords'
        ? `${cleaned}${cleaned ? ', ' : ''}photorealistic, real human skin, natural film grain, true-to-life lighting`
        : (cleaned || '现代写实商业风');
      fixes.push(`${key} 净化`);
    }
  }
  return { changed: fixes.length > 0, fixes };
}

export function commercialDirectorAnchor(): string {
  return `\n\n【商业广告·硬性风格要求】这是现代商业广告片,必须用**当代现实主义**:真实当代人物 + 真实现代产品 + 现代生活/职场/都市场景。genre 必须是现代题材(如「现代商业」「都市生活」),**严禁古装/古风/古代/历史剧/戏曲/汉服/宫廷/武侠/玄幻/仙侠**等任何年代戏或奇幻设定;styleKeywords **不得**出现 ancient / period / historical / hanfu / costume / imperial / dynasty 等词。产品按真实现代包装呈现,不要做成古董/铜壶/陶瓷等仿古道具。\n【仿真人实拍质感·硬性】画面必须是**真人实拍/真实摄影**质感:photorealistic、shot on cinema camera (ARRI/RED)、real human skin with pores、natural film grain、true-to-life lighting。**严禁任何 3D 渲染/CGI/动画质感**:styleKeywords **绝不可**出现 octane render / 3d render / unreal engine / CGI / cartoon / anime / illustration / stylized / render quality 等渲染或卡通词(这些会让成片变塑料 3D 感)。追求广告大片级的**真实人物与真实产品**。`;
}

/**
 * 主管线自动派生片尾卡文案:**宁缺毋滥** —— 只有「确为商业题材」且「末镜有一句干净 CTA 台词」
 * 才出卡;否则返回 null(不加卡,避免硬塞低质卡反伤成片)。CTA 文字取 Writer 真实台词(干净中文),
 * 由后期烧录(不交给视频模型 → 零乱码)。
 */
export function deriveEndCard(idea: string, lastDialogue?: string, productLine?: string): EndCardText | null {
  if (!isCommercialIdea(idea)) return null;
  const cta = (lastDialogue || '').replace(/^[…。\s]+/, '').trim();
  // CTA 句要短而完整:2–24 字、不含换行(单句标语);太长/空 → 不出卡
  if (!cta || cta.length < 2 || cta.length > 24 || /[\r\n]/.test(cta)) return null;
  const slogan = (productLine || '').trim();
  return { title: cta, slogan: slogan && slogan.length <= 20 ? slogan : undefined };
}

/**
 * v12.53.0 开场 Hook 卡文案派生(短视频前 2s 留存):**宁缺毋滥** —— 只有商业题材且有一句
 * 短 hook(显式 hookLine 优先,否则首镜台词)才出卡;太长(>16 字)/含换行/空 → 不出卡。
 */
export function deriveHookCard(idea: string, firstDialogue?: string, hookLine?: string): EndCardText | null {
  if (!isCommercialIdea(idea)) return null;
  const line = (hookLine || firstDialogue || '').replace(/^[…。\s]+/, '').trim();
  if (!line || line.length < 2 || line.length > 16 || /[\r\n]/.test(line)) return null;
  return { title: line };
}

/**
 * v12.77.0 Hook 公式化选句(留存公式:73% 电商广告死在头 3 秒)。
 * 在开场若干句台词里按公式排序挑最抓人的一句(而非傻取首镜):
 *   1. 痛点问句(?/吗/呢 结尾)—— 最强 pattern-interrupt
 *   2. 感叹句(!结尾)
 *   3. 任意合规短句
 * 均需 2-16 字、无换行;清洗开头省略号。全不合格 → null(宁缺毋滥)。纯函数可测。
 */
export function pickHookLine(dialogues: Array<string | undefined | null>, maxScan: number = 3): string | null {
  const clean = (dialogues || [])
    .slice(0, maxScan)
    .map((d) => (d || '').replace(/^[…。\s]+/, '').trim())
    .filter((d) => d.length >= 2 && d.length <= 16 && !/[\r\n]/.test(d));
  if (clean.length === 0) return null;
  const question = clean.find((d) => /[?？]$|[吗呢]\s*[?？!!。]?$/.test(d));
  if (question) return question;
  const exclaim = clean.find((d) => /[!!]$/.test(d));
  if (exclaim) return exclaim;
  return clean[0];
}

export interface EndCardLayout {
  titleSize: number;
  sloganSize: number;
  titleY: number;     // 主标第一行顶端 y(只有一行时)
  sloganY: number;    // 副标 y
  accentY: number;    // 玫瑰点缀线 y
  accentW: number;
  maxWidth: number;   // 文字最宽占到多少像素(左右留白)
}

/** 按画布尺寸算字号/位置 —— 竖屏字相对更大、整体偏上居中;横屏稍小、垂直居中。 */
export function endCardLayout(w: number, h: number): EndCardLayout {
  const vertical = h > w;
  return {
    titleSize: Math.round(h * (vertical ? 0.058 : 0.095)),
    sloganSize: Math.round(h * (vertical ? 0.026 : 0.042)),
    titleY: Math.round(h * (vertical ? 0.37 : 0.34)),
    sloganY: Math.round(h * (vertical ? 0.565 : 0.62)),
    accentY: Math.round(h * (vertical ? 0.52 : 0.55)),
    accentW: Math.round(w * 0.16),
    maxWidth: Math.round(w * 0.86),
  };
}

/** v12.74.0 品牌色规范化:'#FF5533' / 'ff5533' / '0xFF5533' → ffmpeg 色串 '0xFF5533';非法 → null。 */
export function normalizeHexColor(c?: string | null): string | null {
  if (!c) return null;
  const m = String(c).trim().match(/^(?:#|0x)?([0-9a-fA-F]{6})$/);
  return m ? `0x${m[1].toUpperCase()}` : null;
}

/**
 * 把主标 / 副标排进画面。点缀线是固定的锚:主标行数多了往上长,副标行数多了往下长,三者不会叠在一起。
 * 一行就装得下的短标题,位置与字号和原来一样。
 */
export function layoutEndCardText(o: {
  w: number; h: number; title?: string; slogan?: string; accentColor?: string; font: Pick<TextFont, 'measure'>;
}): TextBlock[] {
  const L = endCardLayout(o.w, o.h);
  const blocks: TextBlock[] = [];
  if (o.title) {
    const t = fitTitle(o.title, { maxWidth: L.maxWidth, px: L.titleSize, maxRows: 4, measure: o.font.measure });
    const gap = L.titleSize * 0.55;
    blocks.push({ ...t, color: '0xFFFFFF', top: Math.max(o.h * 0.06, Math.min(L.titleY, L.accentY - gap - blockHeight(t.rows.length, t.px))) });
  }
  if (o.slogan) {
    const s = fitTitle(o.slogan, { maxWidth: L.maxWidth, px: L.sloganSize, maxRows: 4, measure: o.font.measure });
    blocks.push({ ...s, color: normalizeHexColor(o.accentColor) || '0xF3D9DE', top: L.sloganY });
  }
  return blocks;
}

export interface EndCardVfInput {
  w: number;
  h: number;
  /** buildEndCardAss 的产物(写在临时目录里) */
  assFile: string;
  /** 只放了要用的那个字体的目录(lib/ass-text 的 stageFontDir) */
  fontsDir: string | null;
  bg: 'blur' | 'solid';   // blur=用末帧模糊压暗(承接画面);solid=纯色卡
  accentColor?: string;   // v12.74 品牌色(点缀线+副标),接受 #RRGGBB/0xRRGGBB;缺省玫瑰(零回归)
}

/** 卡上的文字 → ASS。 */
export function buildEndCardAss(o: {
  w: number; h: number; durSec: number; title?: string; slogan?: string; accentColor?: string; font: TextFont;
}): string {
  return buildTextAss({ w: o.w, h: o.h, durSec: o.durSec, font: o.font, blocks: layoutEndCardText(o) });
}

/**
 * 构造片尾卡 `-vf` 滤镜串(输入 1 路视频:末帧静图 或 lavfi color)。
 * blur:`scale increase+crop` 填满 → gblur → 压暗提饱和;然后点缀线、文字。
 * 文字一律在 ASS 文件里(绝不内联进命令,杜绝转义/乱码)。
 */
export function buildEndCardVf(input: EndCardVfInput): string {
  const { w, h } = input;
  const L = endCardLayout(w, h);
  const parts: string[] = [];

  if (input.bg === 'blur') {
    parts.push(`scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`);
    parts.push(`gblur=sigma=16`);
    parts.push(`eq=brightness=-0.22:saturation=1.05`);
  } else {
    // solid 卡:输入本就是 color 源,无需 scale;仅轻微暗角可选,这里保持纯净
  }

  // 点缀线(在主副标之间)——v12.74 品牌色可配,缺省玫瑰。
  // x 直接给数:drawbox 表达式里的 `w` 是**方框自己的宽**不是画面宽,原来写 (w-宽)/2 恒为 0,线一直贴在最左边
  const accent = normalizeHexColor(input.accentColor) || '0xE8A0AE';
  parts.push(
    `drawbox=x=${Math.round((w - L.accentW) / 2)}:y=${L.accentY}:w=${L.accentW}:h=3:color=${accent}@0.9:t=fill`,
  );
  parts.push(assFilter(input.assFile, input.fontsDir));
  parts.push('format=yuv420p');
  return parts.join(',');
}
