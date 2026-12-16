/**
 * lib/ass-text — 把排好的标题文字写成 ASS,交给 libass 画(片头片尾卡、封面标题、品牌片头片尾共用)。
 *
 * 原来这几处用 ffmpeg 的 drawtext。换掉它有四个具体原因,都实测过:
 *  - drawtext 会展开文本里的 `%`:标题是「限时立减50%」时**整行字消失**,ffmpeg 照样退出码 0;
 *  - 多行文字只能左对齐(居中对齐要 ffmpeg 7.0 以上),折了行的标题没法居中;
 *  - 字体里没有的字直接画成方框(思源 CN 版没有韩文),libass 会换别的字体补上;
 *  - 字体集合(.ttc)只能用第 0 款 —— Noto CJK 的第 0 款是日文字形;而且 npm 随包的 Linux 版 ffmpeg 根本没有 drawtext。
 *
 * 排版(折行、字号)由 lib/text-fit 先算好,这里只负责摆位置。纯函数 + 一个放字体的小工具。
 */
import fs from 'fs';
import path from 'path';
import { assFontName, pickFontFace, type FontFace } from './font-file';
import { makeMeasure, type Measure } from './text-fit';
import { assTime } from './ass-karaoke';

/** 一段已经折好行的文字;每行水平居中。 */
export interface TextBlock {
  rows: string[];
  /** 字身高(像素) */
  px: number;
  /** 第一行字面顶端的 y(像素) */
  top: number;
  /** '0xRRGGBB' / '#RRGGBB' */
  color: string;
  /** 0–1,缺省 1 */
  opacity?: number;
  shadow?: number;
  startSec?: number;
  fadeInSec?: number;
}

/** 行距(以字身高为 1)。 */
export const ROW_PITCH = 1.32;
export const blockHeight = (rows: number, px: number): number => (rows > 0 ? px * (1 + (rows - 1) * ROW_PITCH) : 0);

export interface TextFont { name: string; face: FontFace | null; measure: Measure; file: string | null }

/** 字体文件 → 烧字要用的三样:字体名、字宽、行高比例。lang 决定字体集合里用哪个地区的字形。 */
export function textFont(file: string | null | undefined, lang?: string | null): TextFont {
  const face = pickFontFace(file, lang);
  return { name: assFontName(face, file), face, measure: makeMeasure(face), file: file || null };
}

const colour = (c: string, opacity = 1) => {
  const m = /([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c) || ['', 'FF', 'FF', 'FF'];
  const a = Math.round((1 - Math.max(0, Math.min(1, opacity))) * 255).toString(16).padStart(2, '0');
  return `&H${a}${m[3]}${m[2]}${m[1]}`.toUpperCase();
};

/** ASS 里 `{}` 是指令、`\` 是转义 —— 换成全角同形字;`%` 不特殊,原样保留。 */
export const escapeAssText = (s: string): string =>
  s.replace(/\\/g, '＼').replace(/\{/g, '｛').replace(/\}/g, '｝').replace(/[\r\n\t]+/g, ' ');

/** 生成整份 ASS。每行各是一条事件,按行中心定位,不依赖 libass 的自动折行。 */
export function buildTextAss(o: { w: number; h: number; durSec: number; font: Pick<TextFont, 'name' | 'face'>; blocks: TextBlock[] }): string {
  const ratio = o.font.face?.lineRatio ?? 1.2;
  // 行框中心到汉字字面中心的距离(汉字字面居于基线上方 0.38 字身高处)
  const lift = o.font.face ? (o.font.face.ascent - o.font.face.descent) / 2 - 0.38 : 0;
  const styles: string[] = []; const events: string[] = [];
  o.blocks.forEach((b, i) => {
    styles.push(`Style: T${i},${o.font.name},${(b.px * ratio).toFixed(1)},${colour(b.color, b.opacity)},&H00FFFFFF,&H00000000,&H66000000,0,0,0,0,100,100,0,0,1,0,${b.shadow ?? 0},5,0,0,0,1`);
    const fade = b.fadeInSec ? `\\fad(${Math.round(b.fadeInSec * 1000)},0)` : '';
    b.rows.forEach((r, k) => {
      const y = b.top + b.px * (0.5 + k * ROW_PITCH - lift);
      events.push(`Dialogue: 0,${assTime(b.startSec ?? 0)},${assTime(o.durSec + 1)},T${i},,0,0,0,,{\\q2\\pos(${(o.w / 2).toFixed(1)},${y.toFixed(1)})${fade}}${escapeAssText(r)}`);
    });
  });
  return [
    '[Script Info]', 'ScriptType: v4.00+', 'WrapStyle: 2', 'ScaledBorderAndShadow: yes', `PlayResX: ${o.w}`, `PlayResY: ${o.h}`, '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles, '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text', ...events, '',
  ].join('\n');
}

/**
 * 把要用的那一个字体文件单独放进一个目录,给滤镜的 fontsdir。
 * 不直接指向字体所在目录:libass 会把那个目录里的**每一个**字体读进内存(用户的字体目录可以有几 GB)。
 */
export function stageFontDir(fontFile: string | null | undefined, workDir: string): string | null {
  if (!fontFile) return null;
  const dir = path.join(workDir, 'fonts');
  try {
    fs.mkdirSync(dir, { recursive: true });
    const to = path.join(dir, path.basename(fontFile));
    if (!fs.existsSync(to)) { try { fs.symlinkSync(fontFile, to); } catch { fs.copyFileSync(fontFile, to); } }
    return dir;
  } catch { return path.dirname(fontFile); }
}

/**
 * 滤镜串里单引号包着的路径。ffmpeg 要拆两层:先拆滤镜图(单引号里一切照字面,反斜杠也不转义),再拆滤镜参数(`:`、`'`、`\` 有含义)。
 * 所以路径里的单引号(「Tom's Mac」)不能写成 `\'` —— 那会提前收尾;要先收引号、转义出一个 `\'` 留给第二层、再开引号。
 */
export const escapeFilterPath = (p: string): string =>
  p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "'\\\\\\''");

/** 滤镜串要放进 shell 命令的双引号里时(合成器的 sh$):上面的反斜杠得再护一层。Windows 的 cmd 不吃反斜杠转义,照原样。 */
export const shQuoteFilter = (vf: string): string => (process.platform === 'win32' ? vf : vf.replace(/(["\\$`])/g, '\\$1'));

/** `subtitles=` 滤镜。 */
export const assFilter = (assFile: string, fontsDir: string | null): string =>
  `subtitles='${escapeFilterPath(assFile)}'${fontsDir ? `:fontsdir='${escapeFilterPath(fontsDir)}'` : ''}`;
