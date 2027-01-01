import { readClipColor } from './clip-color';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveFFmpegPath, resolveFFprobePath } from './ffmpeg-bin';
import { rates, type EditRate } from './edit-timebase';
import { validRange, type TrimInfo, type ClipRange, type TrimPreview } from './clip-trim';

export class TrimFailure extends Error {
  constructor(
    message: string,
    readonly status = 422,
  ) {
    super(message);
  }
}
export const contentStamp = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const source = (file: string) => ['-protocol_whitelist', 'file', '-f', 'mov', '-i', file];
const safe = (signal?: AbortSignal) => ({
  signal,
  timeout: 45000,
  maxBuffer: 2 * 1024 * 1024,
  killSignal: 'SIGKILL' as const,
});
export async function probeTrimVideo(file: string, signal?: AbortSignal) {
  const result = await promisify(execFile)(
    resolveFFprobePath(),
    [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,width,height,pix_fmt,color_range,color_space,color_transfer,color_primaries,avg_frame_rate,r_frame_rate,time_base,start_time,duration,sample_rate,channels',
      '-of',
      'json',
      ...source(file),
    ],
    safe(signal),
  );
  const streams = JSON.parse(result.stdout).streams;
  const video = streams.filter((s: { codec_type: string }) => s.codec_type === 'video');
  const audio = streams.filter((s: { codec_type: string }) => s.codec_type === 'audio');
  const v = video[0],
    a = audio[0];
  if (
    video.length !== 1 ||
    audio.length > 1 ||
    !v.width ||
    !v.height ||
    v.width % 2 ||
    v.height % 2 ||
    v.width * v.height > 3840 * 2160 ||
    !(Number(v.duration) > 0 && Number(v.duration) <= 120.05)
  )
    throw new TrimFailure('请选择两分钟内、偶数宽高、至多 4K 的单画面 MP4，最多保留一条声音轨道。');
  if (
    a &&
    (!(Number(a.sample_rate) > 0 && Number(a.sample_rate) <= 192000) ||
      a.channels > 8 ||
      !Number.isFinite(Number(a.start_time) - Number(v.start_time)) ||
      Math.abs(Number(a.start_time) - Number(v.start_time)) > 0.001)
  )
    throw new TrimFailure('源片声音起点或声道配置不支持，请先校准音画。');
  const rate = [v.avg_frame_rate, v.r_frame_rate].find((s) => Object.hasOwn(rates, s)) as
    EditRate | undefined;
  if (!rate) throw new TrimFailure('需要 23.976、24、25、29.97 或 30 fps 的恒定帧率片段。');
  const [n, d] = rate.split('/').map(Number);
  const [num, den] = String(v.time_base).split('/').map(Number);
  if (!Number.isSafeInteger(num) || !Number.isSafeInteger(den) || num <= 0 || den <= 0 || den / num < n / d)
    throw new TrimFailure('源片时基异常。');
  const timestamps = await promisify(execFile)(
    resolveFFprobePath(),
    [
      '-v',
      'error',
      '-threads',
      '1',
      '-select_streams',
      'v:0',
      '-show_frames',
      '-show_entries',
      'frame=best_effort_timestamp',
      '-of',
      'json',
      ...source(file),
    ],
    safe(signal),
  );
  const pts: number[] = JSON.parse(timestamps.stdout).frames?.map(
    (s: { best_effort_timestamp: number }) => s.best_effort_timestamp,
  );
  if (
    timestamps.stderr.trim() ||
    !pts?.length ||
    pts.length > 3600 ||
    pts.some(
      (t, i) =>
        !Number.isSafeInteger(t) ||
        (i > 0 && t <= pts[i - 1]) ||
        Math.abs(t - pts[0] - (i * d * den) / n / num) > 0.51,
    )
  )
    throw new TrimFailure('视频存在坏帧、变帧率或跳时，不能保证单帧修剪。');
  return {
    rate,
    frames: pts.length,
    color: readClipColor(v),
    width: Number(v.width),
    height: Number(v.height),
    sound: !!a,
    audioSeconds: Number(a?.duration) || 0,
  };
}
export async function trimLocal(
  bytes: Buffer,
  request: { action: 'preview' | 'export'; range?: ClipRange; stamp?: string },
  signal?: AbortSignal,
): Promise<TrimPreview | Buffer> {
  if (bytes.toString('ascii', 4, 8) !== 'ftyp') throw new TrimFailure('仅支持本机 MP4。');
  const stamp = contentStamp(bytes);
  if (request.action === 'export' && (!request.range || !request.stamp))
    throw new TrimFailure('请先预览修剪范围。', 400);
  if (request.stamp !== undefined && request.stamp !== stamp)
    throw new TrimFailure('视频内容已变，请重新读取。', 409);
  const dir = await mkdtemp(join(tmpdir(), 'wc-frame-trim-'));
  try {
    const input = join(dir, 'source.mp4');
    await writeFile(input, bytes, { mode: 0o600, signal });
    const { rate, sound, frames, color } = await probeTrimVideo(input, signal);
    const info: TrimInfo = { rate, sound, frames, stamp };
    const range = request.range === undefined ? { start: 0, end: frames } : request.range;
    if (!validRange(range, frames)) throw new TrimFailure('请保留至少一帧，且不要超出原片。', 400);
    const { start, end } = range;
    const command = [
      '-v',
      'error',
      '-nostdin',
      '-xerror',
      '-threads',
      '1',
      '-filter_threads',
      '1',
      ...source(input),
      '-map',
      '0:v:0',
      '-map_metadata',
      '-1',
      '-map_chapters',
      '-1',
    ];
    if (request.action === 'preview') {
      const vf =
        'select=eq(n\\,' +
        start +
        ')+eq(n\\,' +
        (end - 1) +
        '),scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2,setsar=1';
      await promisify(execFile)(
        resolveFFmpegPath(),
        [
          ...command,
          '-an',
          '-vsync',
          '0',
          '-vf',
          vf,
          '-frames:v',
          start === end - 1 ? '1' : '2',
          '-threads',
          '1',
          '-start_number',
          '1',
          join(dir, 'frame%d.jpg'),
        ],
        safe(signal),
      );
      const jpeg = async (n: number) =>
        'data:image/jpeg;base64,' + (await readFile(join(dir, 'frame' + n + '.jpg'))).toString('base64');
      const first = await jpeg(1);
      return { ...info, color, start, end, first, last: end === start + 1 ? first : await jpeg(2) };
    }
    const [n, d] = rate.split('/').map(Number);
    const seconds = (f: number) => ((f * d) / n).toFixed(9);
    const output = join(dir, 'trimmed.mp4');
    const vf = 'trim=start_frame=' + start + ':end_frame=' + end + ',setpts=PTS-STARTPTS';
    const audio = sound
      ? [
          '-map',
          '0:a:0',
          '-af',
          'asetpts=PTS-STARTPTS,atrim=start=' +
            seconds(start) +
            ':end=' +
            seconds(end) +
            ',asetpts=PTS-STARTPTS',
          '-c:a',
          'aac',
        ]
      : ['-an'];
    await promisify(execFile)(
      resolveFFmpegPath(),
      [
        ...command,
        '-vf',
        vf,
        '-r',
        rate,
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-threads',
        '2',
        '-preset',
        'veryfast',
        '-crf',
        '18',
        ...audio,
        '-fs',
        String(49 * 1024 * 1024),
        '-movflags',
        '+faststart',
        output,
      ],
      safe(signal),
    );
    if ((await stat(output)).size > 48 * 1024 * 1024) throw new TrimFailure('输出超过 48 MiB，请缩短范围。');
    const check = await probeTrimVideo(output, signal);
    if (check.rate !== rate || check.frames !== end - start || check.sound !== sound)
      throw new TrimFailure('输出帧数、帧率或声轨不符，已停止下载。');
    return await readFile(output, { signal });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
