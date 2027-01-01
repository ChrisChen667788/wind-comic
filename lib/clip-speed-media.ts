import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveFFmpegPath } from './ffmpeg-bin';
import { contentStamp, probeTrimVideo, TrimFailure } from './clip-trim-media';
import { speedSchedule, frameTime, type SpeedSource } from './clip-speed';
import { speedCurveToSetpts } from './speed-curve';

export function speedFilters(input: unknown, source: SpeedSource) {
  const result = speedSchedule(input, source);
  if (!result) throw new TrimFailure('请核对起始帧、间距、声音选项和变速后的片长。', 400);
  const { plan, frames, steps } = result;
  const seconds = (frame: number) => frameTime(frame, source.rate);
  const curve = steps.map((s) => ({ t: seconds(s.start), speed: (s.end - s.start) / (s.to - s.from) }));
  const warp = speedCurveToSetpts(curve, seconds(source.frames));
  if (!warp) throw new TrimFailure('变速方案无效。', 400);
  // Extend the last source frame across any fractional tail, then enforce exact frame count.
  const filters = [
    '[0:v:0]settb=AVTB,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop=3,setpts=' +
      warp +
      ',fps=' +
      source.rate +
      ':round=near,trim=end_frame=' +
      frames +
      ',setpts=PTS-STARTPTS[screen]',
  ];
  const sound = plan.audio === 'follow';
  if (sound) {
    const samples = (frame: number) => Math.round(seconds(frame) * 48000);
    const pads = steps.map((_, i) => '[a' + i + ']').join('');
    filters.push('[0:a:0]aresample=48000,asetpts=PTS-STARTPTS,asplit=' + steps.length + pads);
    const labels = steps.map((s, i) => {
      const rate = Math.round(
        (48000 * (samples(s.end) - samples(s.start))) / (samples(s.to) - samples(s.from)),
      );
      const label = '[t' + i + ']';
      // Varispeed deliberately changes pitch. Never append generated silence.
      filters.push(
        '[a' +
          i +
          ']atrim=start_sample=' +
          samples(s.start) +
          ':end_sample=' +
          samples(s.end) +
          ',asetpts=PTS-STARTPTS,asetrate=' +
          rate +
          ',aresample=48000,asetpts=N/SR/TB' +
          label,
      );
      return label;
    });
    filters.push(labels.join('') + 'concat=n=' + steps.length + ':v=0:a=1,asetpts=N/SR/TB[track]');
  }
  return { graph: filters.join(';'), frames, sound };
}
export async function renderSpeed(bytes: Buffer, stamp: string, input: unknown, signal?: AbortSignal) {
  if (bytes.toString('ascii', 4, 8) !== 'ftyp' || contentStamp(bytes) !== stamp)
    throw new TrimFailure('原片已变，请重新读取。', 409);
  const dir = await mkdtemp(join(tmpdir(), 'wc-clip-speed-'));
  try {
    const src = join(dir, 'input.mp4'),
      dest = join(dir, 'speed.mp4');
    await writeFile(src, bytes, { signal, mode: 0o600 });
    const meta = await probeTrimVideo(src, signal);
    const { graph, frames, sound } = speedFilters(input, meta);
    await promisify(execFile)(
      resolveFFmpegPath(),
      [
        '-nostdin',
        '-v',
        'error',
        '-xerror',
        '-threads',
        '1',
        '-filter_complex_threads',
        '1',
        '-protocol_whitelist',
        'file',
        '-f',
        'mov',
        '-i',
        src,
        '-filter_complex',
        graph,
        '-map',
        '[screen]',
        ...(sound ? ['-map', '[track]', '-c:a', 'aac', '-ac', '2'] : ['-an']),
        '-map_metadata',
        '-1',
        '-map_chapters',
        '-1',
        '-c:v',
        'libx264',
        '-crf',
        '18',
        '-preset',
        'veryfast',
        '-pix_fmt',
        'yuv420p',
        '-threads',
        '2',
        '-r',
        meta.rate,
        '-fs',
        String(49 * 1024 * 1024),
        '-movflags',
        '+faststart',
        dest,
      ],
      { signal, timeout: 90000, maxBuffer: 512 * 1024, killSignal: 'SIGKILL' },
    );
    if ((await stat(dest)).size > 48 * 1024 * 1024)
      throw new TrimFailure('变速输出超过 48 MiB，请先缩短原片。');
    const check = await probeTrimVideo(dest, signal);
    if (
      check.rate !== meta.rate ||
      check.frames !== frames ||
      check.sound !== sound ||
      (sound && Math.abs(check.audioSeconds - frameTime(frames, meta.rate)) > 0.025)
    )
      throw new TrimFailure('原声长度不足或音画边界不一致，已停止导出。可核对原片或选择静音。');
    return await readFile(dest, { signal });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
