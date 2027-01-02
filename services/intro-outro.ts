/**
 * services/intro-outro — Sprint B.4 片头 / 片尾自动生成
 *
 * 职责:
 *   · 给一个项目元数据(标题 / cover / 角色 roster), 拼出
 *     - intro.mp4: 1.5s 封面图 + 标题 + "by Wind Comic" 淡入
 *     - outro.mp4: 2.0s "Made by Wind Comic" + 角色 roster 平移
 *   · 文字按画面宽度排好(lib/text-fit)交给 libass 画, 配 scale + 静音音轨, 不用预设动画文件
 *
 * 不做的事:
 *   · 不直接调用 composeVideo —— 上层(orchestrator / export 路由) 拿到 intro/outro 路径后,
 *     在 concat 列表里前后塞两段, 让 composer 把它们和正片一起 concat
 *   · 不烧入字体文件依赖 —— 缺 fontFile 时让 libass 用系统默认字体
 *
 * 决策:
 *   · 时长固定 (1.5s intro / 2.0s outro) — 太长用户会跳过, 太短读不清字
 *   · 片头封面 = 项目第一张分镜图 (orchestrator 已经持久化, 路径直接传进来)
 *   · 片尾文案统一 "Made by Wind Comic" + 项目标题, 不让用户自定义(开源项目宣发)
 *
 * 字段全用 export, 给单测和 export 路由直接消费。
 */

import { estimateExport } from '@/lib/export-space';
import { writeExport, stopOnLowSpace } from '@/lib/export-write';
import { ffmpeg } from '@/lib/ffmpeg-bin';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { assFilter, blockHeight, buildTextAss, stageFontDir, textFont, type TextBlock, type TextFont } from '@/lib/ass-text';
import { fitTitle } from '@/lib/text-fit';
import { sniffTextLanguage } from '@/lib/language-detect';

export const INTRO_DURATION_S = 1.5;
export const OUTRO_DURATION_S = 2.0;
export const INTRO_OUTRO_RESOLUTION = { width: 1920, height: 1080 };
export const INTRO_OUTRO_FPS = 24;

export interface IntroOutroOptions {
  /** 项目标题 */
  title: string;
  /** 用作 intro 背景的封面图本地路径(必须 ffmpeg 能直接读) */
  coverImagePath?: string;
  /** 角色 roster — outro 平移列表 */
  characters?: Array<{ name: string; role?: string }>;
  /** 字体文件路径 (ttf/otf), 缺省让 ffmpeg 用 fallback */
  fontFile?: string;
  /** 输出目录, 默认 os.tmpdir() */
  outputDir?: string;
  /** 自定义 brand 名, 默认 "Wind Comic" */
  brand?: string;
}

export interface IntroOutroResult {
  introPath: string;
  outroPath: string;
  introDuration: number;
  outroDuration: number;
}

type Measured = Pick<TextFont, 'measure'>;
const FRAME = INTRO_OUTRO_RESOLUTION;
/** 一行放得下就保持原来的字号和位置;放不下折成两行(项目名最长 30 个字,72px 一行只装得下 26 个)。 */
const fit = (text: string, px: number, font: Measured) => fitTitle(text.replace(/[\r\n\t]+/g, ' '), { maxWidth: FRAME.width * 0.86, px, maxRows: 2, measure: font.measure });

/** 片头文字:标题居中(0~0.6s 淡入),"by 品牌" 在标题下方(0.4s 后淡入)。标题两行时往上长,不压到品牌那行。 */
export function layoutIntroText(o: { title: string; brand: string; font: Measured }): TextBlock[] {
  const mid = FRAME.height / 2;
  const title = fit(o.title, 72, o.font);
  const brandTop = mid + 60 - 14;
  return [
    { ...title, color: '0xFFFFFF', top: Math.min(mid - 30 - title.px / 2, brandTop - 36 - blockHeight(title.rows.length, title.px)), fadeInSec: 0.6 },
    { ...fit(`by ${o.brand}`, 28, o.font), color: '0xE8C547', top: brandTop, startSec: 0.4, fadeInSec: 0.6 },
  ];
}

/** 片尾文字:品牌居中常显,作品名在下方(0.3s 后淡入),角色名单(最多 6 个)贴底(0.8s 后淡入)。 */
export function layoutOutroText(o: { title: string; brand: string; characters: Array<{ name: string; role?: string }>; font: Measured }): TextBlock[] {
  const mid = FRAME.height / 2;
  const brand = fit(`Made by ${o.brand}`, 64, o.font);
  const blocks: TextBlock[] = [
    { ...brand, color: '0xE8C547', top: mid - 60 + 32 - blockHeight(brand.rows.length, brand.px) },
    { ...fit(`「${o.title}」`, 36, o.font), color: '0xFFFFFF', top: mid + 20 - 18, startSec: 0.3, fadeInSec: 0.6 },
  ];
  const roster = o.characters.slice(0, 6).map((c) => c.name).filter(Boolean).join('  ·  ');
  if (roster) {
    const r = fit(roster, 28, o.font);
    blocks.push({ ...r, color: '0xFFFFFF', opacity: 0.85, top: FRAME.height - 80 - blockHeight(r.rows.length, r.px), startSec: 0.8, fadeInSec: 0.6 });
  }
  return blocks;
}

/**
 * 构建 intro 段的 ffmpeg complexFilter 字符串数组.
 * 输入:[0:v] = 封面图(或纯黑 color 源);textFilter = 画文字的滤镜(lib/ass-text 的 assFilter)
 * 输出:[vout][aout]
 */
export function buildIntroFilters(opts: { textFilter: string; duration?: number; hasCover: boolean }): string[] {
  const dur = opts.duration ?? INTRO_DURATION_S;
  const filters: string[] = [];
  if (opts.hasCover) {
    // 把封面 scale 填满 1920x1080, 加暗化遮罩, 再叠文字
    filters.push(
      `[0:v]scale=${FRAME.width}:${FRAME.height}:force_original_aspect_ratio=increase,crop=${FRAME.width}:${FRAME.height},setsar=1,fps=${INTRO_OUTRO_FPS},trim=duration=${dur},setpts=PTS-STARTPTS[bg]`,
    );
    filters.push(
      `[bg]drawbox=x=0:y=0:w=iw:h=ih:color=black@0.45:t=fill[bgdim]`,
    );
  } else {
    // 没 cover → 用纯黑 color 源
    filters.push(
      `color=c=black:s=${FRAME.width}x${FRAME.height}:r=${INTRO_OUTRO_FPS}:d=${dur}[bgdim]`,
    );
  }
  filters.push(`[bgdim]${opts.textFilter}[vout]`);
  // 静音音轨
  filters.push(
    `anullsrc=r=44100:cl=stereo,atrim=0:${dur}[aout]`,
  );
  return filters;
}

/**
 * 构建 outro 段的 filters.
 * 输入: 无视频源(纯黑 color 源)
 * 输出: [vout][aout]
 */
export function buildOutroFilters(opts: { textFilter: string; duration?: number }): string[] {
  const dur = opts.duration ?? OUTRO_DURATION_S;
  return [
    `color=c=black:s=${FRAME.width}x${FRAME.height}:r=${INTRO_OUTRO_FPS}:d=${dur}[bg]`,
    `[bg]${opts.textFilter}[vout]`,
    `anullsrc=r=44100:cl=stereo,atrim=0:${dur}[aout]`,
  ];
}

/**
 * 主入口:并行生成 intro.mp4 + outro.mp4. 返回两个路径.
 *
 * 失败 -> reject. 调用方可以选择"intro/outro 失败就跳过"(不影响正片合成).
 */
export async function generateIntroOutro(opts: IntroOutroOptions, signal?: AbortSignal): Promise<IntroOutroResult> {
  const brand = opts.brand || 'Wind Comic';
  const outDir = opts.outputDir || path.join(os.tmpdir(), `wc-intro-outro-${Date.now()}`);
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  const introPath = path.join(outDir, 'intro.mp4');
  const outroPath = path.join(outDir, 'outro.mp4');

  const characters = opts.characters || [];
  // 文字和字体放临时目录,画完即删
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wc-intro-text-'));
  try {
    const font = textFont(opts.fontFile, sniffTextLanguage([opts.title, ...characters.map((c) => c.name)].join('\n')));
    const fontsDir = stageFontDir(opts.fontFile, work);
    const textFilter = (name: string, durSec: number, blocks: TextBlock[]) => {
      const file = path.join(work, `${name}.ass`);
      fs.writeFileSync(file, buildTextAss({ w: FRAME.width, h: FRAME.height, durSec, font, blocks }), 'utf-8');
      return assFilter(file, fontsDir);
    };
    const results = await Promise.allSettled([
      runFfmpeg({
        signal,
        input: opts.coverImagePath,
        filters: buildIntroFilters({
          textFilter: textFilter('intro', INTRO_DURATION_S, layoutIntroText({ title: opts.title, brand, font })),
          hasCover: !!opts.coverImagePath,
        }),
        output: introPath,
      }),
      runFfmpeg({
        signal,
        input: undefined,
        filters: buildOutroFilters({
          textFilter: textFilter('outro', OUTRO_DURATION_S, layoutOutroText({ title: opts.title, brand, characters, font })),
        }),
        output: outroPath,
      }),
    ]);
    // Allow both encoders to close before removing their staging directory.
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }

  return {
    introPath,
    outroPath,
    introDuration: INTRO_DURATION_S,
    outroDuration: OUTRO_DURATION_S,
  };
}

/**
 * 构建「intro + 正片 + outro」三段重编码 concat 的 filter_complex(纯函数,可测)。
 * 三段视频都 scale+pad 到正片 WxH(兼容任意画幅);正片无音轨则给中段补静音(否则 concat a=1 缺流报错)。
 * 输入序号约定:0=intro,1=正片,2=outro。
 */
export function buildWrapConcatFilters(opts: { width: number; height: number; hasAudio: boolean; duration: number }): string[] {
  const { width, height, hasAudio, duration } = opts;
  const vnorm = (i: number, label: string) =>
    `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${INTRO_OUTRO_FPS},format=yuv420p[${label}]`;
  const filters: string[] = [vnorm(0, 'v0'), vnorm(1, 'v1'), vnorm(2, 'v2')];
  let midAudio = '[1:a]';
  if (!hasAudio) {
    filters.push(`anullsrc=r=44100:cl=stereo:d=${Math.max(0.1, duration || 1)}[a1gen]`);
    midAudio = '[a1gen]';
  }
  filters.push(`[v0][0:a][v1]${midAudio}[v2][2:a]concat=n=3:v=1:a=1[vout][aout]`);
  return filters;
}

/** 探测视频分辨率 / 是否有音轨 / 时长(给 wrap 的 scale+pad 和补静音用)。 */
async function probeVideo(filePath: string): Promise<{ width: number; height: number; hasAudio: boolean; duration: number }> {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(filePath, (err, data) => {
      if (err) return reject(err);
      const streams = data.streams || [];
      const v = streams.find((s) => s.codec_type === 'video');
      resolve({
        width: Number(v?.width) || 1920,
        height: Number(v?.height) || 1080,
        hasAudio: streams.some((s) => s.codec_type === 'audio'),
        duration: Number(data.format?.duration) || 0,
      });
    });
  });
}

/**
 * 把 intro/outro 前后包到正片上,输出一个新 mp4(v12.258 出口接线)。
 *
 * 为兼容任意画幅/编码(intro/outro 固定 1080p 横屏,正片可能竖屏/别的编码):三段都 **scale+pad
 * 到正片分辨率后重编码 concat**(不是 -c copy),从而永远拼得上。正片若无音轨,给中段补静音,
 * 否则 concat a=1 会因缺流报错。
 */
export async function wrapWithIntroOutro(finalVideoPath: string, opts: IntroOutroOptions): Promise<string> {
  const { width, height, hasAudio, duration } = await probeVideo(finalVideoPath);

  const outDir = opts.outputDir || path.join(os.tmpdir(), `wc-wrapped-${Date.now()}`);
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'wrapped.mp4');

  const filters = buildWrapConcatFilters({ width, height, hasAudio, duration });

  const budget = estimateExport(fs.statSync(finalVideoPath).size, duration + INTRO_DURATION_S + OUTRO_DURATION_S, width * height);
  await writeExport(outPath, budget, async (file, signal) => {
    const { introPath, outroPath } = await generateIntroOutro({ ...opts, outputDir: path.dirname(file) }, signal);
    if (signal.aborted) throw Error('已停止合成');
    await new Promise<void>((resolve, reject) => {
      const command = ffmpeg()
        .input(introPath)
        .input(finalVideoPath)
        .input(outroPath)
        .complexFilter(filters)
        .outputOptions([
          '-map', '[vout]', '-map', '[aout]',
          '-c:v', 'libx264', '-preset', 'fast', '-crf', '20',
          '-c:a', 'aac', '-b:a', '128k', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
        ])
        .output(file)
        .on('start', () => stopOnLowSpace(command, signal))
        .on('end', () => resolve())
        .on('error', (e) => reject(e));
      command.run();
    });
  });
  return outPath;
}

function runFfmpeg(opts: {
  signal?: AbortSignal;
  input?: string;
  filters: string[];
  output: string;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const cmd = ffmpeg();
    if (opts.input) {
      cmd.input(opts.input).inputOptions(['-loop', '1']);
    }
    cmd
      .complexFilter(opts.filters)
      .outputOptions([
        '-map', '[vout]',
        '-map', '[aout]',
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '20',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
      ])
      .output(opts.output)
      .on('start', () => { if (opts.signal) stopOnLowSpace(cmd, opts.signal); })
      .on('end', () => resolve())
      .on('error', (e) => reject(e))
      .run();
  });
}
