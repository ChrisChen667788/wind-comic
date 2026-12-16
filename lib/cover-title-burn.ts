/**
 * lib/cover-title-burn (v12.3.2) — 封面标题烧入(阶段二十二)。
 *
 * 此前封面标题只在浏览器端 CSS 叠层预览,下载的封面没标题。这里算标题在封面「标题安全区」
 * (复用 getTitleSafeArea 几何)里的版式:按**这张图的真实宽高**定字号、折行,底框跟着文字走。
 * 纯函数可单测;真烧入由 services/cover-title-service 跑 ffmpeg。
 * 无可用 CJK 字体 → 调用方跳过烧入、保留原封面(诚实降级,中文不烧成方块)。
 */
import type { TitleSafeArea } from './cover-candidates';
import { cjkFontCandidates } from './text-control';
import { fitTitle } from './text-fit';
import { assFilter, blockHeight, type TextBlock, type TextFont } from './ass-text';

/**
 * CJK 字体候选:env 指定的优先,其余与字幕、片尾卡用同一份清单(开源可商用在前,系统专有字体只在末位兜底)。
 *
 * v12.234 时这里自己有一份清单,改一处漏一处:Alpine 的字体目录两份都没有。现在只剩一份,在 lib/text-control。
 */
export function coverFontCandidates(): string[] {
  const env = process.env.COVER_FONT_FILE || process.env.SUBTITLE_FONT_FILE || process.env.CJK_FONT_FILE;
  return [...(env ? [env] : []), ...cjkFontCandidates()];
}

export interface CoverTitleLayout {
  block: TextBlock;
  /** 半透明底框(像素) */
  box: { x: number; y: number; w: number; h: number };
}

/** 字号按图高 4.5% 起,装不进安全区的宽度就折行(最多 3 行)、再装不下才缩字;水平居中,从安全区顶部往下排。 */
export function layoutCoverTitle(o: { w: number; h: number; title: string; safeArea: TitleSafeArea; font: Pick<TextFont, 'measure'> }): CoverTitleLayout {
  const size = Math.max(18, Math.round(o.h * 0.045));
  const pad = (px: number) => Math.max(8, Math.round(px / 3));
  const fit = fitTitle(o.title, { maxWidth: (o.w * o.safeArea.widthPct) / 100 - 2 * pad(size), px: size, maxRows: 3, measure: o.font.measure });
  const top = (o.h * o.safeArea.topPct) / 100;
  const textW = Math.max(0, ...fit.rows.map((r) => o.font.measure(r))) * fit.px;
  const p = pad(fit.px);
  return {
    block: { ...fit, top, color: '0xFFFFFF', shadow: 2 },
    box: {
      x: Math.max(0, Math.round((o.w - textW) / 2 - p)), y: Math.round(top - p),
      w: Math.min(o.w, Math.round(textW + 2 * p)), h: Math.round(blockHeight(fit.rows.length, fit.px) + 2 * p),
    },
  };
}

/** 底框 + 文字(文字在 ASS 文件里)。 */
export function buildCoverTitleVf(box: CoverTitleLayout['box'], assFile: string, fontsDir: string | null): string {
  return `drawbox=x=${box.x}:y=${box.y}:w=${box.w}:h=${box.h}:color=black@0.5:t=fill,${assFilter(assFile, fontsDir)}`;
}
