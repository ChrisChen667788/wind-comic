import { planClipColor, describeClipColor } from './clip-color';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveFFmpegPath } from './ffmpeg-bin';
import { contentStamp, probeTrimVideo, TrimFailure } from './clip-trim-media';
import { frameTime } from './clip-speed';
import { boundaryPlan, type BoundaryRequest } from './transition-boundary';

type Media = { bytes: Buffer; stamp: string };
export async function joinShots(left: Media, right: Media, request: BoundaryRequest, signal?: AbortSignal) {
  for (const source of [left, right]) {
    if (source.bytes.toString('ascii', 4, 8) !== 'ftyp' || contentStamp(source.bytes) !== source.stamp)
      throw new TrimFailure('镜头原片已变，请重新读取。', 409);
  }
  const dir = await mkdtemp(join(tmpdir(), 'wc-boundary-'));
  try {
    const dest = join(dir, 'transition.mp4');
    const inputs = [join(dir, 'left.mp4'), join(dir, 'right.mp4')];
    const probe = async (i: number, source: Media) => {
      await writeFile(inputs[i], source.bytes, { mode: 0o600, signal });
      return probeTrimVideo(inputs[i], signal);
    };
    const a = await probe(0, left),
      b = await probe(1, right);
    if (a.rate !== b.rate || a.width !== b.width || a.height !== b.height)
      throw new TrimFailure('请选择相同分辨率和帧率的两段原片。');
    const colors = planClipColor(a.color, b.color);
    if (!colors.allowed) throw new TrimFailure(colors.reason);
    if (colors.convert && request?.mapFull !== true)
      throw new TrimFailure('请先确认将全范围转换为 BT.709 视频范围。', 400);
    const rate = a.rate;
    const plan = boundaryPlan(request, a.frames, b.frames, rate);
    if (!plan) throw new TrimFailure('请检查两段范围、叠化帧数和总时长。', 400);
    if (request.choice === 'shorten' && !plan.overlap)
      throw new TrimFailure('没有可用的叠化余量，请改为硬切或补帧。', 400);
    const { overlap, before, after, offset, output } = plan;
    const t = (f: number) => frameTime(f, rate).toFixed(9),
      samples = (f: number) => Math.round(frameTime(f, rate) * 48000);
    const filters: string[] = [];
    const tracks: string[] = [];
    const length = samples(output);
    const fadeStart = samples(offset);
    const fadeLength = samples(offset + overlap) - fadeStart;
    const sound = a.sound || b.sound;
    for (const [i, r] of [request.left, request.right].entries()) {
      const pad = i ? after : before;
      // FFmpeg 7.0 loses the declared frame rate after setpts, which xfade
      // requires. Give fps one lookahead frame even on a single-frame trim,
      // then discard that guard before mixing. A hard cut needs neither.
      const freeze = overlap
        ? ',tpad=start_mode=clone:start=' + (i ? pad : 0) + ':stop_mode=clone:stop=' + (i ? 1 : pad + 1)
        : '';
      const source = i ? b.color : a.color;
      const convert = colors.known
        ? ',scale=in_range=' +
          (source.range === 'pc' ? 'pc' : 'tv') +
          ':out_range=tv:in_color_matrix=bt709:out_color_matrix=bt709'
        : '';
      const normalize = convert + ',setsar=1,format=yuv444p,settb=1/(' + rate + '),setpts=N';
      const cfr = overlap ? ',fps=' + rate + ',trim=end_frame=' + (r.end - r.start + pad) : '';
      filters.push(
        '[' +
          i +
          ':v:0]trim=start_frame=' +
          r.start +
          ':end_frame=' +
          r.end +
          freeze +
          normalize +
          cfr +
          '[v' +
          i +
          ']',
      );
      // With short or asymmetric inputs FFmpeg 7 can end acrossfade before
      // draining both streams. Place actual audio on the output sample clock
      // and fade each side independently. A missing track is simply silence.
      if ((i ? b : a).sound) {
        const delay = i ? samples(offset + pad) : 0;
        const label = '[a' + i + ']';
        tracks.push(label);
        filters.push(
          '[' +
            i +
            ':a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo' +
            ',atrim=start_sample=' +
            samples(r.start) +
            ':end_sample=' +
            samples(r.end) +
            ',asetpts=N/SR/TB' +
            (delay ? ',adelay=' + delay + 'S:all=1' : '') +
            ',apad=whole_len=' +
            length +
            ',atrim=end_sample=' +
            length +
            (overlap ? ',afade=t=' + (i ? 'in' : 'out') + ':ss=' + fadeStart + ':ns=' + fadeLength : '') +
            label,
        );
      }
    }
    const mix = overlap
      ? 'xfade=transition=fade:duration=' + t(overlap) + ':offset=' + t(offset)
      : 'concat=n=2:v=1:a=0';
    filters.push('[v0][v1]' + mix + ',trim=end_frame=' + output + ',settb=1/(' + rate + '),setpts=N[v]');
    if (sound)
      filters.push(
        tracks.join('') +
          (tracks.length === 2 ? 'amix=inputs=2:normalize=0:duration=longest,' : '') +
          'asetpts=N/SR/TB[a]',
      );
    await promisify(execFile)(
      resolveFFmpegPath(),
      [
        '-nostdin',
        '-v',
        'error',
        '-xerror',
        '-filter_complex_threads',
        '1',
        ...inputs.flatMap((file) => [
          '-threads',
          '1',
          '-protocol_whitelist',
          'file',
          '-f',
          'mov',
          '-i',
          file,
        ]),
        '-filter_complex',
        filters.join(';'),
        '-map',
        '[v]',
        ...(sound ? ['-map', '[a]', '-c:a', 'aac'] : ['-an']),
        '-map_metadata',
        '-1',
        '-map_chapters',
        '-1',
        '-r',
        rate,
        '-c:v',
        'libx264',
        '-threads',
        '2',
        ...(colors.known
          ? ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv']
          : []),
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'veryfast',
        '-crf',
        '18',
        '-movflags',
        '+faststart',
        '-fs',
        String(49 * 1024 * 1024),
        dest,
      ],
      { timeout: 90000, maxBuffer: 512 * 1024, signal, killSignal: 'SIGKILL' },
    );
    if ((await stat(dest)).size > 48 * 1024 * 1024)
      throw new TrimFailure('转场片段超过 48 MiB，请缩短两侧范围。');
    const check = await probeTrimVideo(dest, signal);
    if (
      colors.known
        ? !describeClipColor(check.color).known || check.color.range !== 'tv'
        : check.color.primaries || check.color.transfer || check.color.range || check.color.matrix
    )
      throw new TrimFailure('输出色彩标记与确认的处理方式不符，已停止下载。');
    if (
      check.frames !== output ||
      check.rate !== rate ||
      check.sound !== sound ||
      (sound && Math.abs(check.audioSeconds - frameTime(output, rate)) > 0.025)
    )
      throw new TrimFailure('转场音画长度与预览不一致，已停止下载。');
    return await readFile(dest, { signal });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
