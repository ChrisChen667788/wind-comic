import { lstat, readFile, realpath, open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { contentStamp, probeTrimVideo } from './clip-trim-media';
import { frameTime } from './clip-speed';
import { resolveFFmpegPath, resolveFFprobePath } from './ffmpeg-bin';
import { previewTextFile } from './caption-files';
import {
  parseInspectionPlan,
  frameStride,
  inspectPixels,
  type InspectionPlan,
  type Finding,
} from './delivery-inspection';

const safe = { timeout: 120000, killSignal: 'SIGKILL' as const, maxBuffer: 8 * 1024 * 1024 };
async function ordinary(file: string, maxBytes: number) {
  const attrs = await lstat(file);
  if (!attrs.isFile() || attrs.size <= 0 || attrs.size > maxBytes) throw Error('invalid input');
  return attrs;
}
export function inspectText(
  text: string,
  caption: InspectionPlan['captions'][number],
  ms: number,
  item: number,
): Finding | undefined {
  const originals = Array.from({ length: caption.count }, (_, i) => ({
    id: String(i + 1),
    label: '',
    startMs: -1 - i,
    endMs: -1 - i,
  }));
  const parsed = previewTextFile(text, originals, ms);
  if (!caption.file.toLowerCase().endsWith('.' + parsed.format))
    return { code: 'caption-format', item, message: '字幕扩展名与文件格式不符' };
  if (parsed.errors.length) return { code: 'caption-time', item, message: parsed.errors[0] };
  if (parsed.missing.length)
    return { code: 'caption-count', item, message: '字幕缺少第 ' + parsed.missing[0] + ' 条' };
  for (const [i, r] of parsed.rows.entries()) {
    if (r.number !== i + 1)
      return { code: 'caption-order', item, message: '字幕编号不连续，第 ' + (i + 1) + ' 块' };
    if (i && r.startMs < parsed.rows[i - 1].endMs)
      return { code: 'caption-overlap', item, message: '第 ' + (i + 1) + ' 条字幕与上一条重叠' };
  }
}

async function pixels(file: string, audio: boolean) {
  // Decode audio as well. The null muxer discards samples after decoding without writing a media file.
  const { stdout, stderr } = await promisify(execFile)(
    resolveFFmpegPath(),
    [
      '-nostdin',
      '-v',
      'error',
      '-xerror',
      '-threads',
      '2',
      '-protocol_whitelist',
      'file',
      '-f',
      'mov',
      '-i',
      file,
      '-map',
      '0:v:0',
      '-vf',
      'scale=32:18:flags=area',
      '-threads',
      '1',
      '-pix_fmt',
      'rgb24',
      '-vsync',
      '0',
      '-f',
      'rawvideo',
      'pipe:1',
      ...(audio ? ['-map', '0:a:0', '-f', 'null', '-'] : []),
    ],
    { ...safe, encoding: 'buffer' },
  );
  if (stderr.length || !stdout.length || stdout.length % frameStride) throw Error('decode');
  return stdout;
}
export async function inspectDelivery(manifest: string) {
  await ordinary(manifest, 32 * 1024);
  const dir = dirname(await realpath(manifest));
  const raw = await readFile(manifest, 'utf8');
  const plan = parseInspectionPlan(JSON.parse(raw));
  const file = join(dir, plan.file),
    issues: Finding[] = [];
  const sec = frameTime(plan.frames, plan.rate);
  const target = {
    rate: plan.rate,
    width: plan.width,
    height: plan.height,
    frames: plan.frames,
    seconds: sec,
    channels: plan.channels,
    cuts: plan.cuts,
    blackAllowed: plan.blackAllowed,
    subtitleCounts: plan.captions.map((c) => c.count),
    requiredCount: plan.required.length,
  };
  let actual:
    | {
        width: number;
        height: number;
        frames: number;
        rate: string;
        seconds: number;
        channels: number;
        audioSeconds: number;
        sha256: string;
      }
    | undefined;
  let duration = sec;
  try {
    await ordinary(file, 256 * 1024 * 1024);
    const handle = await open(file, 'r');
    try {
      const head = Buffer.alloc(8);
      await handle.read(head, 0, 8, 0);
      if (head.toString('ascii', 4) !== 'ftyp') throw Error('mp4');
    } finally {
      await handle.close();
    }
    const sha256 = contentStamp(await readFile(file));
    const info = await probeTrimVideo(file);
    const probe = await promisify(execFile)(
      resolveFFprobePath(),
      ['-v', 'error', '-show_streams', '-of', 'json', '-protocol_whitelist', 'file', '-f', 'mov', '-i', file],
      safe,
    );
    if (probe.stderr.trim()) throw Error('probe');
    const streams = JSON.parse(probe.stdout).streams as {
      codec_type: string;
      duration: string;
      channels?: number;
      sample_aspect_ratio?: string;
      tags?: { rotate?: string };
      side_data_list?: { rotation?: number }[];
    }[];
    const v = streams.find((s) => s.codec_type === 'video')!,
      a = streams.find((s) => s.codec_type === 'audio');
    const channels = Number(a?.channels) || 0;
    duration = frameTime(info.frames, info.rate);
    actual = {
      width: info.width,
      height: info.height,
      frames: info.frames,
      rate: info.rate,
      seconds: Number(v.duration),
      channels,
      audioSeconds: info.audioSeconds,
      sha256,
    };
    if (
      actual.width !== plan.width ||
      actual.height !== plan.height ||
      Number(v.tags?.rotate ?? 0) !== 0 ||
      (v.side_data_list || []).some((s) => s.rotation) ||
      !['1:1', 'N/A', undefined].includes(v.sample_aspect_ratio)
    )
      issues.push({ code: 'geometry', message: '尺寸、旋转角度或像素比例不符' });
    if (info.rate !== plan.rate) issues.push({ code: 'rate', message: '成片分数帧率与目标不符' });
    if (Math.abs(actual.seconds - sec) > 0.5 * frameTime(1, plan.rate))
      issues.push({ code: 'duration', message: '成片时长与清单相差超过半帧' });
    if (channels !== plan.channels || info.sound !== channels > 0)
      issues.push({ code: 'channels', message: '声道数量与清单不符' });
    if (info.sound && Math.abs(info.audioSeconds - duration) > 0.025)
      issues.push({ code: 'audio-duration', message: '音画长度差超过 25 毫秒' });
    const decoded = await pixels(file, info.sound);
    if (decoded.length !== info.frames * frameStride) throw Error('decode');
    issues.push(...inspectPixels(decoded, plan));
    await ordinary(file, 256 * 1024 * 1024);
    if (contentStamp(await readFile(file)) !== sha256)
      issues.push({ code: 'changed', message: '验收期间成片发生变化' });
  } catch {
    issues.push({ code: 'media', message: '成片缺失、损坏或不符合本机解码范围，请检查文件和媒体工具' });
  }
  for (const [i, c] of plan.captions.entries()) {
    try {
      const path = join(dir, c.file);
      await ordinary(path, 2 * 1024 * 1024);
      const error = inspectText(await readFile(path, 'utf8'), c, Math.round(1000 * duration), i + 1);
      if (error) issues.push(error);
    } catch {
      issues.push({ code: 'caption-missing', item: i + 1, message: '字幕缺失、过大或不可读' });
    }
  }
  for (const [i, name] of plan.required.entries()) {
    try {
      await ordinary(join(dir, name), 1024 ** 3);
    } catch {
      issues.push({ code: 'missing', item: i + 1, message: '附件缺失、空白或超限' });
    }
  }
  await ordinary(manifest, 32 * 1024);
  if (raw !== (await readFile(manifest, 'utf8')))
    issues.push({ code: 'changed', message: '验收期间清单发生变化' });
  return {
    format: 'wind-comic/qc-report-v1',
    ok: issues.length === 0,
    target,
    actual,
    firstFrame: issues.find((i) => i.frame !== undefined)?.frame,
    issues,
  };
}
