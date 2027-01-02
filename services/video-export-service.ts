/**
 * v3.5.1 — 平台导出服务.
 *
 * 把已合成的成片再处理成"目标平台版本": 横竖屏转换 (buildAspectFilter) + 平台风格
 * 字幕烧录 (buildSubtitlesFilter). 不动 composeVideo 主流程 — 这是 additive 后处理,
 * 用户点"导出抖音竖屏版"才跑.
 *
 * 真正 spawn ffmpeg, 失败 throw. 调用方 (API route) catch.
 */

import { exportEstimate, writeExport, stopOnLowSpace } from '@/lib/export-write';
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resolveFFmpegPath } from '@/lib/ffmpeg-bin';
import { buildAspectFilter, type ExportAspect, type FitMode } from '@/lib/video-export';
import { buildSubtitlesFilter, escapeSubtitlePath, type SubtitlePlatform } from '@/lib/subtitle-burn';
import { audioBitrateForPlatform } from '@/lib/audio-encode';
import { findCjkFont, parseSrtCues, refitSrt } from '@/lib/text-control';
import { stageFontDir, textFont } from '@/lib/ass-text';
import { makeMeasure, planForFrame } from '@/lib/text-fit';
import { getSubtitleStyle } from '@/lib/subtitle-burn';

export interface PlatformExportOptions {
  /** 输入成片绝对路径. */
  inputPath: string;
  /** 输出目录, 默认与输入同目录. */
  outputDir?: string;
  /** 目标比例. */
  aspect: ExportAspect;
  /** 适配方式. 默认 blur-pad (短视频标配). */
  fit?: FitMode;
  /** 字幕平台风格预设. 不传 = 不烧字幕. */
  subtitlePlatform?: SubtitlePlatform;
  /** SRT/ASS 字幕路径. subtitlePlatform 给了才用. */
  subtitlePath?: string;
  /** 输出文件名 (不含扩展名). 默认 input 名 + 平台后缀. */
  outName?: string;
  /** v12.196:字幕语种(ja/ko/ru 选跨平台可显字体;不传 = 按 SRT 内容嗅探). */
  lang?: string | null;
}

export interface PlatformExportResult {
  outputPath: string;
  aspect: ExportAspect;
  width: number;
  height: number;
}

function runFfmpeg(bin: string, args: string[], signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    stopOnLowSpace(child, signal);
    let err = '';
    child.stderr.on('data', (c) => { err = (err + c.toString()).slice(-2048); });
    child.on('error', (e) => reject(e));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exit ${code}: ${err.slice(-400)}`));
    });
  });
}

/**
 * 把字幕按**目标画面**重新折行:同一份 SRT,横屏一行装得下 40 来个字,竖屏只有 15 个。
 * 返回折好行的临时 SRT 与整部片统一的字号;读不懂的字幕文件返回 null(照原样烧)。
 */
export function fitPlatformSubtitles(srt: string, o: { w: number; h: number; platform: SubtitlePlatform; lang?: string | null }): { srt: string; fontSize: number } | null {
  const cues = parseSrtCues(srt);
  if (!cues.length) return null;
  const style = getSubtitleStyle(o.platform, o.lang);
  const font = textFont(findCjkFont(), o.lang);
  // 平台样式里点名的字体不一定就是 findCjkFont 找到的那个(Arial、DejaVu Sans、没装的 Noto Sans JP 会被系统替换):
  // 对得上才用它的真实字宽;对不上按「行高比例最小、字最宽」估,宁可早折行也不切字
  const known = !!font.face && [font.name, font.face.family, font.face.fullName].includes(style.fontName);
  const guess = makeMeasure(null);
  const plan = planForFrame(cues.map((c) => c.text), {
    w: o.w, h: o.h, lineHeightPx: (style.fontSize / 1080) * o.h,
    lineRatio: known ? font.face!.lineRatio : 1.1, measure: known ? font.measure : (t) => guess(t) * 1.1,   // 平台样式多是粗体,比常规体宽
  });
  return { srt: refitSrt(cues, plan.cuesOf), fontSize: Number((style.fontSize * plan.scale).toFixed(1)) };
}

/**
 * 导出平台版本. 横竖屏转换 (+可选字幕烧录), 输出 mp4.
 */
export async function exportForPlatform(opts: PlatformExportOptions): Promise<PlatformExportResult> {
  if (!opts.inputPath || !fs.existsSync(opts.inputPath)) {
    throw new Error(`exportForPlatform: input not found: ${opts.inputPath}`);
  }
  const bin = resolveFFmpegPath();
  const fit = opts.fit ?? 'blur-pad';
  const outDir = opts.outputDir || path.dirname(opts.inputPath);
  fs.mkdirSync(outDir, { recursive: true });

  const aspectFilter = buildAspectFilter({ targetAspect: opts.aspect, fit });

  const baseName = opts.outName
    || `${path.basename(opts.inputPath, path.extname(opts.inputPath))}-${opts.aspect.replace(':', 'x')}`;
  const outputPath = path.join(outDir, `${baseName}.mp4`);

  // 拼 filter:
  //   - aspect.vf (contain/cover) 是单链, 可直接拼字幕
  //   - aspect.filterComplex (blur-pad) 已是 complex, 字幕需接在最后一个输出上
  const args: string[] = ['-y', '-i', opts.inputPath];

  let subFilter = '';
  let workDir: string | null = null;      // 折好行的字幕、要用的字体放这里,导完即删
  const estimate = await exportEstimate(opts.inputPath, aspectFilter.width * aspectFilter.height);
  await writeExport(outputPath, estimate, async (file, signal) => {
    try {
      if (opts.subtitlePlatform && opts.subtitlePath && fs.existsSync(opts.subtitlePath)) {
        // v12.196:语种字体覆盖此前从未接入烧录路径(ja/ko/ru 在 Linux 上豆腐块)——
        // 显式 lang 优先,否则按字幕内容嗅探;canvasH 让 marginV 等比落安全区
        let lang = opts.lang ?? null;
        if (!lang) {
          try {
            const { sniffTextLanguage } = require('@/lib/language-detect') as typeof import('@/lib/language-detect');
            lang = sniffTextLanguage(fs.readFileSync(opts.subtitlePath, 'utf-8'));
          } catch { /* 嗅探失败保持原字体 */ }
        }
        const fitted = /\.srt$/i.test(opts.subtitlePath)
          ? fitPlatformSubtitles(fs.readFileSync(opts.subtitlePath, 'utf-8'), { w: aspectFilter.width, h: aspectFilter.height, platform: opts.subtitlePlatform, lang })
          : null;
        workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'platform-sub-'));
        const burnPath = fitted ? path.join(workDir, 'subtitles.srt') : opts.subtitlePath;
        if (fitted) fs.writeFileSync(burnPath, fitted.srt, 'utf-8');
        subFilter = buildSubtitlesFilter(burnPath, opts.subtitlePlatform, fitted ? { fontSize: fitted.fontSize } : {}, lang, stageFontDir(findCjkFont(), workDir));
      }

      if (aspectFilter.filterComplex) {
        // blur-pad: 复杂链. 末尾 overlay 输出后接字幕 (若有)
        const fc = subFilter
          ? `${aspectFilter.filterComplex}[v];[v]${subFilter}`
          : aspectFilter.filterComplex;
        args.push('-filter_complex', fc);
      } else {
        // contain/cover: 简单 vf, 字幕用逗号续接
        const vf = subFilter ? `${aspectFilter.vf},${subFilter}` : aspectFilter.vf!;
        args.push('-vf', vf);
      }

      args.push(
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
        '-c:a', 'aac', '-b:a', audioBitrateForPlatform(opts.subtitlePlatform),
        '-movflags', '+faststart',
        file,
      );
      await runFfmpeg(bin, args, signal);
    } finally {
      if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
    }
  });
  if (!fs.existsSync(outputPath)) {
    throw new Error('exportForPlatform: ffmpeg finished but output missing');
  }
  return { outputPath, aspect: opts.aspect, width: aspectFilter.width, height: aspectFilter.height };
}

/** 给 escapeSubtitlePath 暴露一个稳定入口 (API 校验路径用). */
export { escapeSubtitlePath };
