/**
 * lib/text-fit — 往画面里烧字之前,先把字排进画面里。
 *
 * 字幕、片头片尾卡、封面标题、品牌片头、平台导出,五处原来都是「按画面高度定字号,然后居中画」,
 * 没有一处看过画面**宽度**。横屏宽,看不出来;竖屏一行只装得下九个来字,超了就从左右两头切掉。
 * 这里是它们共用的那一份:量字宽、按词折行、折不下再缩字号、字幕太长就拆成前后两条。
 *
 * 宽度单位一律是「字身高」(一个汉字 = 1)。纯函数,不碰文件系统。
 */
import type { FontFace } from './font-file';

export type Measure = (text: string) => number;

const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uff60\uffe0-\uffe6]/u;

/** 没有字体可量时的字宽估算。宁可估宽:估窄了会切字,估宽了只是早一点折行。 */
export function approxAdvance(ch: string): number {
  if (/\p{M}|[\u200b-\u200f\u2060\ufe0e\ufe0f]/u.test(ch)) return 0;
  if (WIDE.test(ch)) return 1;
  if (/\p{Extended_Pictographic}/u.test(ch)) return 1.3;
  if (/\s/.test(ch)) return 0.3;
  if (/[ijlIt.,:;'!|()[\]]/.test(ch)) return 0.4;
  if (/[mwMWшщжюыфШЩЖЮЫФ@%&—…]/.test(ch)) return 1;
  if (/\p{Lu}/u.test(ch)) return 0.78;
  return 0.64;
}

/**
 * 量字宽。字体里没有的字,libass 会换别的字体画,而它按**行高**对齐字号:替补字体的行高比例小,
 * 字就更大(思源 1.448 → 一般字体 1.1 左右,大约 1.3 倍)。按最坏的估。
 */
export function makeMeasure(face: FontFace | null): Measure {
  const inflate = face ? Math.max(1, face.lineRatio / 1.1) : 1;
  return (text) => {
    let w = 0;
    for (const ch of text) {
      const a = face ? face.advance(ch.codePointAt(0) as number) : null;
      w += a ?? approxAdvance(ch) * inflate;
    }
    return w;
  };
}

/** 不能出现在行首的字符(收尾标点、后置符号)与不能留在行尾的字符(起始标点、前置符号)。 */
const NO_START = /^[\p{Pe}\p{Pf}、。,.!?;:,。!?;:…—–\-~~·・%%℃°ーゝ々ぁぃぅぇぉっゃゅょァィゥェォッャュョ/]+$/u;
const NO_END = /[\p{Ps}\p{Pi}$¥€£¥#@]$/u;
/** 中文里跟着前一个词走的单字助词:「你的 / 走了 / 好吗」不拆到下一行开头。 */
const ZH_TAIL = /^[的了吗呢吧啊呀嘛着过们地得]$/;
const NUMERAL_END = /(?:[0-9]|[零〇一二两三四五六七八九十百千万亿几半])$/;
const HIRAGANA = /^\p{Script=Hiragana}+$/u;
const PUNCT_END = /[\p{P}]\s*$/u;

let segmenter: { segment(s: string): Iterable<{ segment: string }> } | null | undefined;
function words(text: string): string[] {
  if (segmenter === undefined) {
    try { segmenter = new Intl.Segmenter(undefined, { granularity: 'word' }); } catch { segmenter = null; }
  }
  return segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text);
}

/** 切成「不该从中间断开」的小段。空格并到前一段末尾(折行时自然被裁掉)。 */
export function wrapUnits(text: string): string[] {
  const out: string[] = [];
  for (const seg of words(text.replace(/\s+/g, ' ').trim())) {
    const prev = out[out.length - 1];
    if (prev === undefined) { out.push(seg); continue; }
    const open = !/\s$/.test(prev);                       // 前一段后面没有空格,才谈得上粘连
    const glue = seg === ' '
      || NO_START.test(seg)
      || (open && NO_END.test(prev))
      || (open && ZH_TAIL.test(seg) && !PUNCT_END.test(prev))
      || (open && NUMERAL_END.test(prev) && /^\p{Script=Han}$/u.test(seg))
      || (open && HIRAGANA.test(seg) && !PUNCT_END.test(prev) && prev.length + seg.length <= 6);
    if (glue) out[out.length - 1] = prev + seg; else out.push(seg);
  }
  return out;
}

const rowText = (units: string[]) => units.join('').trim();

/** 比一整行还宽的小段(长网址、没有空格的长串)拆成单字。 */
function breakOversized(units: string[], maxW: number, measure: Measure): string[] {
  return units.flatMap((u) => (measure(u.trim()) > maxW ? Array.from(u) : [u]));
}

/**
 * 折成**恰好** rows 行(小段不够时少于 rows 行),让最宽的一行尽量窄。
 * 断在标点后面有优待:多付 8% 的总宽也愿意,读起来顺。返回的行已去掉首尾空格。
 */
export function wrapBalanced(units: string[], rows: number, measure: Measure): string[] {
  const n = units.length;
  const k = Math.min(Math.max(1, rows), n);
  if (n === 0) return [];
  if (k === 1) return [rowText(units)];
  // 前缀和:第 i..j 段的宽度 O(1) 算出来(行尾的空格不算)。长台词也不会把折行算成几秒
  const sum = [0];
  const tail = units.map((u) => measure(u) - measure(u.trimEnd()));
  units.forEach((u, i) => sum.push(sum[i] + measure(u)));
  const width = (i: number, j: number) => sum[j] - sum[i] - tail[j - 1];
  const total = width(0, n);
  const penalty = (j: number) => (PUNCT_END.test(units[j - 1]) ? 0 : total * 0.08);
  // best[r][j]:前 j 段折成 r 行的最小代价;代价 = 最宽行 + 断点罚分,相同代价取更均衡的
  type Cell = { max: number; pen: number; sq: number; from: number };
  const better = (a: Cell, b: Cell | null) => !b || a.max + a.pen < b.max + b.pen - 1e-9
    || (Math.abs(a.max + a.pen - b.max - b.pen) <= 1e-9 && a.sq < b.sq);
  let prev: Array<Cell | null> = Array.from({ length: n + 1 }, (_, j) => (j ? { max: width(0, j), pen: 0, sq: width(0, j) ** 2, from: 0 } : null));
  const trail: Array<Array<Cell | null>> = [prev];
  for (let r = 2; r <= k; r++) {
    const cur: Array<Cell | null> = Array(n + 1).fill(null);
    for (let j = r; j <= n; j++) {
      for (let i = r - 1; i < j; i++) {
        const p = prev[i];
        if (!p) continue;
        const w = width(i, j);
        const cell = { max: Math.max(p.max, w), pen: p.pen + penalty(i), sq: p.sq + w * w, from: i };
        if (better(cell, cur[j])) cur[j] = cell;
      }
    }
    trail.push(cur); prev = cur;
  }
  const out: string[] = [];
  for (let r = k, j = n; r >= 1; r--) {
    const i = r === 1 ? 0 : (trail[r - 1][j] as Cell).from;
    out.unshift(rowText(units.slice(i, j)));
    j = i;
  }
  return out;
}

const widest = (rows: string[], measure: Measure) => rows.reduce((m, r) => Math.max(m, measure(r)), 0);

export interface FittedText {
  rows: string[];
  /** 字身高(像素) */
  px: number;
}

/**
 * 标题类文字(片头片尾卡、封面、品牌片头):放进 maxWidth 宽的框。
 * 先加行、再缩字:一行只肯缩到 90%,两行起只肯缩到 66%,再装不下就再加一行;加到 maxRows 还装不下才继续缩。
 * 文案里自带的换行照办(作者自己分好的行),装不下时从最宽的那段开始再折。
 */
export function fitTitle(text: string, o: { maxWidth: number; px: number; maxRows: number; measure: Measure }): FittedText {
  const paras = text.split(/\r?\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!paras.length) return { rows: [], px: o.px };
  const units = paras.map((p) => breakOversized(wrapUnits(p), o.maxWidth / (o.px * 0.5), o.measure));
  const split = paras.map(() => 1);
  for (;;) {
    const laid = units.map((u, i) => wrapBalanced(u, split[i], o.measure));
    const rows = laid.flat();
    const px = Math.min(o.px, o.maxWidth / Math.max(0.01, widest(rows, o.measure)));
    const enough = px >= o.px * (rows.length === 1 ? 0.9 : 0.66);
    let grow = -1; let w = 0;
    laid.forEach((r, i) => { const m = widest(r, o.measure); if (split[i] < units[i].length && m > w) { w = m; grow = i; } });
    if (enough || rows.length >= o.maxRows || grow < 0) return { rows, px: Math.floor(px * 10) / 10 };
    split[grow]++;
  }
}

/** 一句台词 → 依次显示的若干条字幕,每条最多两行。 */
export type CuesOf = (text: string) => string[];

export interface SubtitlePlan {
  /** 整部片统一的字号倍率(1 = 样式原来的字号) */
  scale: number;
  cuesOf: CuesOf;
}

/**
 * 给一部片的全部台词定字幕版式。
 *
 * - 一条字幕最多两行;两行装不下,先缩字号,**整部片统一缩**(一句大一句小很难看);
 * - 缩到 minScale 还装不下的长台词,拆成前后几条依次显示,不再往小缩 —— 缩到看不清等于没有字幕;
 * - 全是短台词的片子 scale 恒为 1,样式与原来一致。
 */
export function planSubtitles(texts: string[], o: { rowWidth: number; minScale: number; measure: Measure }): SubtitlePlan {
  const { rowWidth, minScale, measure } = o;
  const tight = rowWidth / minScale;                       // 字缩到最小时,一行装得下的宽度
  const unitsOf = (t: string) => breakOversized(wrapUnits(t), rowWidth, measure);
  const room = 2 * tight;                                  // 一条字幕(两行、最小字号)大约装得下的宽度
  const split2 = (t: string): string[] => {                // 拆成若干条,每条在最小字号下两行以内
    const u = unitsOf(t);
    const total = measure(t);
    if (total > room * 4) {                                // 整段独白:先从头切下一条,剩下的接着拆(均衡折行的开销随长度平方涨)
      let w = 0; let cut = 1; let punct = 0;
      for (let i = 0; i < u.length && (w += measure(u[i])) <= room * 0.85; i++) { cut = i + 1; if (PUNCT_END.test(u[i]) && w > room * 0.4) punct = i + 1; }
      const at = punct || cut;
      return [...split2(rowText(u.slice(0, at))), ...split2(rowText(u.slice(at)))];
    }
    for (let k = Math.max(1, Math.ceil(total / room)); k < u.length; k++) {
      const parts = wrapBalanced(u, k, measure);
      if (parts.every((p) => widest(wrapBalanced(unitsOf(p), 2, measure), measure) <= tight)) return parts;
    }
    return u.map((x) => x.trim()).filter(Boolean);
  };
  const memo = new Map<string, string[]>();
  const split = (t: string) => { let v = memo.get(t); if (!v) { v = split2(t); memo.set(t, v); } return v; };
  const clean = (t: string) => t.replace(/\s+/g, ' ').trim();

  let need = 0;
  for (const raw of texts) {
    const t = clean(raw);
    if (!t) continue;
    for (const c of split(t)) if (measure(c) > rowWidth) need = Math.max(need, widest(wrapBalanced(unitsOf(c), 2, measure), measure));
  }
  const scale = need > rowWidth ? Math.max(minScale, Math.floor((rowWidth / need) * 100) / 100) : 1;
  const fits = rowWidth / scale;
  return {
    scale,
    cuesOf: (raw) => {
      const t = clean(raw);
      if (!t) return [];
      return split(t).map((c) => (measure(c) <= fits ? c : wrapBalanced(unitsOf(c), 2, measure).join('\n')));
    },
  };
}

/**
 * 按画面尺寸和样式字号算 planSubtitles 的参数。
 * @param o.lineHeightPx 样式字号换算成像素 —— 即 libass 的 FontSize(行高),不是字身高
 * @param o.lineRatio    字体的「行高 / 字身高」(lib/font-file);不知道用哪个字体时传 1.1,按最宽的估
 */
export function planForFrame(texts: string[], o: { w: number; h: number; lineHeightPx: number; lineRatio: number; measure: Measure }): SubtitlePlan {
  const px = o.lineHeightPx / o.lineRatio;
  // 再小就看不清了:竖屏(手机上看)字身高不低于画面宽的 1/16,横屏不低于画面高的 4.6%
  const floor = o.h > o.w ? o.w / 16 : o.h * 0.046;
  // 93%:libass 给 SRT 的默认左右边距是 10/384,留出来的宽度是 94.8%;再给描边留一点
  return planSubtitles(texts, { rowWidth: (o.w * 0.93) / px, minScale: Math.min(1, floor / px), measure: o.measure });
}

/**
 * 把一句台词的几条字幕排到时间轴上:按字宽分配(字多的多停一会儿),在**说话那段时间**里分完,
 * 最后一条留到本镜结束。speech 缺省 = 整段时长。
 */
export function timeCues(cues: string[], start: number, dur: number, speech?: number): Array<{ text: string; start: number; dur: number }> {
  if (cues.length <= 1) return cues.map((text) => ({ text, start, dur }));
  const span = speech && speech > 0 ? Math.min(speech, dur) : dur;
  const weight = cues.map((c) => Math.max(0.5, Array.from(c).reduce((a, ch) => a + approxAdvance(ch), 0)));
  const total = weight.reduce((a, b) => a + b, 0);
  let acc = 0;
  return cues.map((text, i) => {
    const s = start + (span * acc) / total;
    acc += weight[i];
    const e = i === cues.length - 1 ? start + dur : start + (span * acc) / total;
    return { text, start: s, dur: e - s };
  });
}
