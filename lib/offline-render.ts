import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { basename, dirname, join } from 'node:path';
import { link, lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { contentStamp, probeTrimVideo, trimLocal } from './clip-trim-media';
import { joinShots } from './transition-join';
import { boundaryChoices, boundaryPlan, type BoundaryChoice } from './transition-boundary';
import { planClipColor } from './clip-color';
import { frameTime } from './clip-speed';
import { resolveFFmpegPath } from './ffmpeg-bin';
import { validRange } from './clip-trim';

import { localRenderFormat as schema } from './offline-plan';
const limit = 48 * 1024 * 1024;
const cacheDir = '.wind-comic-offline';
const digest = (value: unknown) =>
  createHash('sha256')
    .update(JSON.stringify([schema, value]))
    .digest('hex');
type Probe = Awaited<ReturnType<typeof probeTrimVideo>>;
type Clip = { file: string; start?: number; end?: number; transition?: BoundaryChoice; frames?: number };
export type RenderEvent = { stage: 'clip' | 'join' | 'film'; index: number; cached: boolean; frames: number };
type Artifact = { key: string; path: string; hash: string; info: Probe; rebuilt: boolean };
function problem(message: string): never {
  const err = new Error(message);
  err.name = 'PlanError';
  throw err;
}
export function parseRenderPlan(input: unknown) {
  const p = input as { format?: string; clips?: Clip[] };
  if (p?.format !== schema || !Array.isArray(p.clips) || !p.clips.length || p.clips.length > 8)
    problem('请提供 1 至 8 镜的离线渲染清单。');
  if (Object.keys(p).some((k) => k !== 'format' && k !== 'clips'))
    problem('清单顶层只支持 format 和 clips。');
  return p.clips.map((c, i) => {
    if (
      !c ||
      typeof c.file !== 'string' ||
      c.file.length > 160 ||
      !/^([^/\\:\x00-\x1f]+)\.mp4$/i.test(c.file) ||
      c.file.startsWith('.') ||
      c.file !== basename(c.file)
    )
      problem('仅限清单目录里的本机 MP4。');
    const choice = c.transition === undefined ? 'cut' : c.transition,
      frames = c.frames === undefined ? 6 : c.frames;
    if (
      typeof choice !== 'string' ||
      !Object.hasOwn(boundaryChoices, choice) ||
      !Number.isSafeInteger(frames) ||
      frames < 1 ||
      frames > 60
    )
      problem('请检查第 ' + (i + 1) + ' 镜的入场方式和帧数。');
    if (
      (c.start !== undefined && (!Number.isSafeInteger(c.start) || c.start < 0)) ||
      (c.end !== undefined && (!Number.isSafeInteger(c.end) || c.end <= (c.start ?? 0)))
    )
      problem('请检查第 ' + (i + 1) + ' 镜的首尾帧号。');
    if (!i && choice !== 'cut') problem('第一镜没有前一镜，请使用硬切。');
    if (Object.keys(c).some((k) => !['file', 'start', 'end', 'transition', 'frames'].includes(k)))
      problem('第 ' + (i + 1) + ' 镜存在不支持的字段。');
    return { file: c.file, start: c.start ?? 0, end: c.end, choice, frames: choice === 'cut' ? 1 : frames };
  });
}
async function regular(file: string, cap = limit) {
  const st = await lstat(file);
  if (!st.isFile() || !st.size || st.size > cap) problem('文件缺失、超限或为符号链接。');
  return st;
}
async function atomic(dest: string, bytes: Buffer | string) {
  const tmp = join(dirname(dest), '.part-' + randomUUID());
  try {
    await writeFile(tmp, bytes, { flag: 'wx', mode: 0o600 });
    await rename(tmp, dest);
  } finally {
    await rm(tmp, { force: true });
  }
}
async function assemble(entries: Artifact[], dest: string, frames: number) {
  const rate = entries[0].info.rate;
  const sound = entries.some((e) => e.info.sound);
  const tagged = planClipColor(entries[0].info.color, entries[0].info.color).known;
  const filters: string[] = [],
    labels: string[] = [];
  for (const [i, e] of entries.entries()) {
    const samples = Math.round(frameTime(e.info.frames, rate) * 48000);
    filters.push('[' + i + ':v:0]settb=1/(' + rate + '),setpts=N[v' + i + ']');
    if (sound) {
      const src = e.info.sound
        ? '[' +
          i +
          ':a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_len=' +
          samples
        : 'anullsrc=channel_layout=stereo:sample_rate=48000';
      filters.push(src + ',atrim=end_sample=' + samples + ',asetpts=N/SR/TB[a' + i + ']');
    }
    labels.push('[v' + i + ']' + (sound ? '[a' + i + ']' : ''));
  }
  filters.push(
    labels.join('') +
      'concat=n=' +
      entries.length +
      ':v=1:a=' +
      (sound ? '1' : '0') +
      '[v]' +
      (sound ? '[a]' : ''),
  );
  filters.push('[v]settb=1/(' + rate + '),setpts=N[out]');
  const encoded = join(dest, '.encode-' + randomUUID() + '.mp4');
  try {
    await promisify(execFile)(
      resolveFFmpegPath(),
      [
        '-nostdin',
        '-v',
        'error',
        '-xerror',
        '-filter_complex_threads',
        '1',
        ...entries.flatMap((e) => [
          '-threads',
          '1',
          '-protocol_whitelist',
          'file',
          '-f',
          'mov',
          '-i',
          e.path,
        ]),
        '-filter_complex',
        filters.join(';'),
        '-map',
        '[out]',
        ...(sound ? ['-map', '[a]', '-c:a', 'aac'] : ['-an']),
        '-map_metadata',
        '-1',
        '-map_chapters',
        '-1',
        '-r',
        rate,
        '-c:v',
        'libx264',
        '-crf',
        '18',
        '-preset',
        'veryfast',
        '-threads',
        '2',
        ...(tagged
          ? ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv']
          : []),
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        '-fs',
        String(limit + 1048576),
        encoded,
      ],
      { timeout: 180000, killSignal: 'SIGKILL', maxBuffer: 512 * 1024 },
    );
    await regular(encoded);
    const probe = await probeTrimVideo(encoded);
    if (
      probe.frames !== frames ||
      probe.sound !== sound ||
      probe.rate !== rate ||
      (sound && Math.abs(probe.audioSeconds - frameTime(frames, rate)) > 0.025)
    )
      problem('总片帧数或音画时长不符，未更新交付文件。');
    return await readFile(encoded);
  } finally {
    await rm(encoded, { force: true });
  }
}
export async function renderOffline(file: string, progress: (event: RenderEvent) => void = () => {}) {
  await regular(file, 32 * 1024);
  const root = dirname(await realpath(file));
  const raw = await readFile(file, 'utf8');
  let manifest: unknown;
  try {
    manifest = JSON.parse(raw);
  } catch {
    problem('无法解析 JSON，请检查双引号和逗号。');
  }
  const clips = parseRenderPlan(manifest);
  const dir = join(root, cacheDir);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const attrs = await lstat(dir);
  if (
    !attrs.isDirectory() ||
    (await realpath(dir)) !== dir ||
    (process.platform !== 'win32' && (attrs.mode & 0o077) !== 0)
  )
    problem('离线缓存必须是清单目录内的私有文件夹。');
  // Cache identities change with the encoder build. Keep build paths and filenames out of receipts.
  const build = await promisify(execFile)(resolveFFmpegPath(), ['-version'], {
    timeout: 10000,
    maxBuffer: 256 * 1024,
  });
  const encoder = digest(['render-1', build.stdout]);
  const events: RenderEvent[] = [];
  async function materialize(
    stage: RenderEvent['stage'],
    index: number,
    identity: unknown,
    force: boolean,
    render: () => Promise<Buffer>,
  ) {
    const key = digest([encoder, stage, index, identity]);
    const pointer = join(dir, key + '.json');
    let hash = '',
      path = '',
      info: Probe | undefined;
    if (!force) {
      try {
        await regular(pointer, 2048);
        const saved = JSON.parse(await readFile(pointer, 'utf8'));
        if (
          saved.key !== key ||
          saved.stage !== stage ||
          saved.index !== index ||
          saved.check !== digest([key, saved.hash, saved.frames, saved.rate]) ||
          typeof saved.hash !== 'string' ||
          !/^[a-f0-9]{64}$/.test(saved.hash)
        )
          problem('缓存记录损坏');
        hash = saved.hash;
        path = join(dir, hash + '.mp4');
        await regular(path);
        if (contentStamp(await readFile(path)) !== hash) problem('缓存文件损坏');
        const probe = await probeTrimVideo(path);
        if (saved.frames !== probe.frames || saved.rate !== probe.rate) problem('缓存参数不符');
        info = probe;
      } catch {
        info = undefined;
      }
    }
    const cached = !!info;
    if (!info) {
      const bytes = await render();
      if (!bytes.length || bytes.length > limit) problem('中间文件过大。');
      hash = contentStamp(bytes);
      path = join(dir, hash + '.mp4');
      await atomic(path, bytes);
      info = await probeTrimVideo(path);
      await atomic(
        pointer,
        JSON.stringify({
          key,
          hash,
          frames: info.frames,
          rate: info.rate,
          stage,
          index,
          check: digest([key, hash, info.frames, info.rate]),
        }),
      );
    }
    const event = { stage, index, cached, frames: info.frames };
    events.push(event);
    progress(event);
    return { key, hash, path, info, rebuilt: !cached };
  }
  const sources: { path: string; stamp: string }[] = [];
  const videos: Artifact[] = [];
  for (const [i, c] of clips.entries()) {
    const input = join(root, c.file);
    await regular(input);
    const bytes = await readFile(input);
    const stamp = contentStamp(bytes);
    sources.push({ path: input, stamp });
    if (bytes.toString('ascii', 4, 8) !== 'ftyp') problem('第 ' + (i + 1) + ' 镜不是 MP4。');
    const probe = await probeTrimVideo(input);
    const color = planClipColor(probe.color, probe.color);
    if (!color.allowed || color.convert) problem('第 ' + (i + 1) + ' 镜请先转为 BT.709 视频范围。');
    const range = { start: c.start, end: c.end ?? probe.frames };
    if (!validRange(range, probe.frames)) problem('第 ' + (i + 1) + ' 镜超出原片。');
    if (i > 0 && i + 1 < clips.length && range.end - range.start < 2) problem('中间镜至少需要 2 帧。');
    const prev = videos[0]?.info;
    if (
      prev &&
      (prev.width !== probe.width ||
        prev.height !== probe.height ||
        prev.rate !== probe.rate ||
        !planClipColor(prev.color, probe.color).allowed)
    )
      problem('请统一各镜分辨率、帧率和色彩标记。');
    videos.push(
      await materialize('clip', i, [stamp, range], false, async () => {
        const out = await trimLocal(bytes, { action: 'export', stamp, range });
        if (!Buffer.isBuffer(out)) problem('未生成片段。');
        return out;
      }),
    );
    const checked = videos[i].info;
    if (
      checked.frames !== range.end - range.start ||
      checked.rate !== probe.rate ||
      checked.sound !== probe.sound ||
      checked.width !== probe.width ||
      checked.height !== probe.height ||
      !planClipColor(checked.color, probe.color).allowed
    )
      problem('第 ' + (i + 1) + ' 镜的输出与原片规格不符。');
  }
  const pairs: Artifact[] = [];
  for (let i = 1; i < videos.length; i++) {
    const a = videos[i - 1],
      b = videos[i],
      c = clips[i];
    // Divide every interior shot once. Only the adjacent pair consumes each half.
    const options = {
      left: { start: i === 1 ? 0 : Math.floor(a.info.frames / 2), end: a.info.frames },
      right: { start: 0, end: i === videos.length - 1 ? b.info.frames : Math.floor(b.info.frames / 2) },
      choice: c.choice,
      frames: c.frames,
    };
    const timing = boundaryPlan(options, a.info.frames, b.info.frames, a.info.rate);
    if (!timing || (!timing.overlap && c.choice === 'shorten'))
      problem('第 ' + (i + 1) + ' 镜转场余量不足，请改为硬切或补帧。');
    const result = await materialize(
      'join',
      i,
      [a.key, a.hash, b.key, b.hash, options],
      a.rebuilt || b.rebuilt,
      async () =>
        joinShots(
          { bytes: await readFile(a.path), stamp: a.hash },
          { bytes: await readFile(b.path), stamp: b.hash },
          options,
        ),
    );
    if (result.info.frames !== timing.output) problem('转场长度不符。');
    pairs.push(result);
  }
  const parts = pairs.length ? pairs : videos;
  const frames = parts.reduce((n, p) => n + p.info.frames, 0);
  if (frames > 3600 || frameTime(frames, parts[0].info.rate) > 120.05)
    problem('离线渲染最长 120 秒、3600 帧。');
  const film = await materialize(
    'film',
    0,
    parts.map((p) => [p.key, p.hash]),
    parts.some((p) => p.rebuilt),
    () => (parts.length === 1 ? readFile(parts[0].path) : assemble(parts, dir, frames)),
  );
  for (const src of sources) {
    await regular(src.path);
    if (contentStamp(await readFile(src.path)) !== src.stamp) problem('原片发生变化，未更新交付文件。');
  }
  if (film.info.frames !== frames || !planClipColor(film.info.color, parts[0].info.color).allowed)
    problem('成片帧数或色彩标记不符。');
  const bytes = await readFile(film.path);
  if (contentStamp(bytes) !== film.hash) problem('成片发生变化。');
  const output = 'film-' + film.hash + '.mp4';
  await regular(file, 32 * 1024);
  if ((await readFile(file, 'utf8')) !== raw) problem('清单发生变化，未更新交付文件。');
  // Publish a separate copy without replacing any previous export, even during concurrent runs.
  const delivery = join(dir, output);
  const temp = join(dir, '.delivery-' + randomUUID());
  try {
    await writeFile(temp, bytes, { flag: 'wx', mode: 0o600 });
    try {
      await link(temp, delivery);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      await regular(delivery);
      if (contentStamp(await readFile(delivery)) !== film.hash)
        problem('同名交付文件已存在且内容不同，请先移走旧文件。');
    }
  } finally {
    await rm(temp, { force: true });
  }
  return { output, frames, events, clips: videos.map((p) => p.hash), joins: pairs.map((p) => p.hash) };
}
