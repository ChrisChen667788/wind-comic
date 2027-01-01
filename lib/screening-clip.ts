import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveFFmpegPath, resolveFFprobePath } from './ffmpeg-bin';
import { screeningMarkPng } from './screening-mark';
import { readLocalMedia } from './handoff-media';

const run = promisify(execFile);
export class ScreeningError extends Error {}
// The visitor never receives a storage URL, an original stream or arbitrary MP4 metadata.
// Decode only a verified local MP4. Fail a long or oversized clip instead of silently cropping.
export async function screeningClip(url: string, signal: AbortSignal, watermark: string, expires: string) {
  const file = await readLocalMedia(url, signal);
  if (file.state !== 'ready' || file.bytes.toString('ascii', 4, 8) !== 'ftyp')
    throw new ScreeningError('仅支持已保存到本机的 MP4 视频。');
  const dir = await mkdtemp(join(tmpdir(), 'wc-screening-'));
  try {
    const src = join(dir, 'in.mp4'),
      out = join(dir, 'out.mp4');
    await writeFile(src, file.bytes, { mode: 0o600, flag: 'wx' });
    const options = { signal, timeout: 25000, maxBuffer: 65536 };
    const probe = await run(
      resolveFFprobePath(),
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-f',
        'mov',
        '-show_entries',
        'format=duration:stream=width,height',
        '-of',
        'json',
        src,
      ],
      options,
    );
    const data = JSON.parse(probe.stdout);
    const duration = Number(data.format?.duration);
    if (
      !(duration > 0 && duration <= 30) ||
      !data.streams?.some((s: { width?: number }) => s.width) ||
      data.streams.some((s: { width: number; height: number }) => s.width * s.height > 10000000)
    )
      throw new ScreeningError('单镜需有视频画面，时长不超过 30 秒，画面不超过 1000 万像素。');
    const mark = join(dir, 'preview.png');
    await writeFile(mark, await screeningMarkPng(watermark, expires), { mode: 0o600, flag: 'wx' });
    await run(
      resolveFFmpegPath(),
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-f',
        'mov',
        '-threads',
        '2',
        '-i',
        src,
        '-i',
        mark,
        '-filter_complex',
        "[0:V:0]scale=640:640:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,pad='max(iw,188)':'max(ih,52)':(ow-iw)/2:(oh-ih)/2[base];[base][1:v]overlay=8:8:eof_action=repeat:repeatlast=1[preview]",
        '-map',
        '[preview]',
        '-map',
        '0:a:0?',
        '-map_metadata',
        '-1',
        '-map_metadata:s',
        '-1',
        '-map_chapters',
        '-1',
        '-sn',
        '-dn',
        '-c:v',
        'libx264',
        '-threads',
        '2',
        '-preset',
        'veryfast',
        '-pix_fmt',
        'yuv420p',
        '-b:v',
        '390k',
        '-maxrate',
        '450k',
        '-bufsize',
        '900k',
        '-c:a',
        'aac',
        '-b:a',
        '64k',
        '-ac',
        '2',
        '-movflags',
        '+faststart',
        '-fs',
        '2800000',
        out,
      ],
      options,
    );
    if ((await stat(out)).size >= 2500000) throw new ScreeningError('预览超过单镜容量限制，请先拆分长镜头。');
    return (await readFile(out)).toString('base64');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
