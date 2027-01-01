import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { resolveFFmpegPath, resolveFFprobePath } from './ffmpeg-bin';
import { findCjkFont } from './text-control';
import { sniffTextLanguage } from './language-detect';
import { assFilter, stageFontDir, textFont, buildTextAss, blockHeight } from './ass-text';
import { layoutEndCardText } from './end-card';
import { introSeconds, codes, type Intro } from './intro-experiment';

const exec = promisify(execFile);
const hash = (v: Buffer | string) => createHash('sha256').update(v).digest('hex');
const allowed = ['-protocol_whitelist', 'file,pipe', '-f', 'mov', '-enable_drefs', '0'];
const strip = ['-map_metadata', '-1', '-map_chapters', '-1'];
export const maxSource = 32 * 1024 * 1024;
export class UnsupportedBase extends Error {}
export class ExperimentFailed extends Error {}
function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new ExperimentFailed();
}
function rate(v: string) {
  const [n, d] = v.split('/').map(Number);
  return n / d;
}
type Stream = {
  codec_name: string;
  codec_type: string;
  pix_fmt: string;
  start_time: string;
  duration: string;
  r_frame_rate: string;
  avg_frame_rate: string;
  width: number;
  height: number;
  sample_aspect_ratio?: string;
  side_data_list?: { rotation?: number }[];
};
function geometry(streams: Stream[]) {
  const [v] = streams.filter((r) => r.codec_type === 'video');
  const [a] = streams.filter((r) => r.codec_type === 'audio');
  if (
    !v ||
    streams.length !== (a ? 2 : 1) ||
    v.codec_name !== 'h264' ||
    v.pix_fmt !== 'yuv420p' ||
    !Number.isFinite(+v.duration) ||
    +v.duration <= 0 ||
    +v.duration > 60.001 ||
    ![24, 25, 30].includes(rate(v.r_frame_rate)) ||
    rate(v.r_frame_rate) !== rate(v.avg_frame_rate) ||
    +v.start_time !== 0 ||
    (v.sample_aspect_ratio && v.sample_aspect_ratio !== '1:1') ||
    Math.min(v.width, v.height) < 180 ||
    Math.max(v.width, v.height) > 1920 ||
    v.width * v.height > 2073600 ||
    v.height % 2 ||
    v.width % 2 ||
    v.side_data_list?.some((d) => d.rotation) ||
    (a &&
      (a.codec_name !== 'aac' ||
        +a.start_time !== 0 ||
        !Number.isFinite(+a.duration) ||
        +a.duration > +v.duration + 0.1))
  )
    throw new UnsupportedBase();
  return { w: v.width, h: v.height, fps: rate(v.r_frame_rate), audio: !!a };
}
export function decodedSequence(raw: string) {
  const rows = raw
    .split(/\r?\n/)
    .filter((line) => /^\s*0,/.test(line))
    .map((line) => line.split(',').map((s) => s.trim()));
  requireValid(
    rows.length > 0 &&
      rows.every((r, i) => Number(r[2]) === i && Number(r[3]) === 1 && /^[a-f0-9]{64}$/.test(r[5])),
  );
  return rows.map((r) => r[5]);
}
function titleCard(intro: Intro, w: number, h: number, fontPath: string) {
  const font = textFont(fontPath, sniffTextLanguage(intro.title));
  const [block] = layoutEndCardText({ w, h, title: intro.title, font });
  requireValid(block && block.rows.join('').replace(/\s/g, '') === intro.title.replace(/\s/g, ''));
  const height = blockHeight(block.rows.length, block.px);
  requireValid(height < h * 0.66);
  const ass = buildTextAss({
    w,
    h,
    font,
    durSec: introSeconds,
    blocks: [{ ...block, top: (h - height) / 2, fadeInSec: intro.motion === 'fade' ? 0.38 : 0 }],
  });
  if (intro.motion !== 'rise') return ass;
  return ass.replace(
    /\\pos\(([\d.]+),([\d.]+)\)/g,
    (_, x, y) => '\\move(' + x + ',' + (+y + Math.round(h * 0.08)) + ',' + x + ',' + y + ',0,380)',
  );
}
export async function renderExperiment(bytes: Buffer, variants: Intro[], signal: AbortSignal) {
  if (
    bytes.length > maxSource ||
    bytes.subarray(4, 8).toString() !== 'ftyp' ||
    variants.length !== codes.length
  )
    throw new UnsupportedBase();
  const dir = await mkdtemp(join(tmpdir(), 'wc-intro-'));
  const options = { signal, cwd: dir, timeout: 60000, maxBuffer: 1024 * 1024, encoding: 'utf8' as const };
  const ff = async (...args: string[]) =>
    (
      await exec(
        resolveFFmpegPath(),
        ['-nostdin', '-hide_banner', '-v', 'error', '-xerror', '-y', '-threads', '2', ...args],
        options,
      )
    ).stdout;
  const frames = async (name: string) =>
    decodedSequence(
      await ff(
        ...allowed,
        '-i',
        name,
        '-map',
        '0:v:0',
        '-an',
        '-vsync',
        '0',
        '-threads',
        '2',
        '-f',
        'framehash',
        '-hash',
        'sha256',
        '-',
      ),
    );
  const audioHash = async (name: string) =>
    (
      await ff(...allowed, '-i', name, '-map', '0:a:0', '-c:a', 'copy', '-f', 'hash', '-hash', 'sha256', '-')
    ).trim();
  try {
    await writeFile(join(dir, 'base.mp4'), bytes);
    const probe = async (name: string) =>
      JSON.parse(
        (
          await exec(
            resolveFFprobePath(),
            ['-v', 'error', ...allowed, '-show_streams', '-of', 'json', name],
            options,
          )
        ).stdout,
      ).streams as Stream[];
    const streams = await probe('base.mp4');
    const { w, h, fps, audio } = geometry(streams);
    const font = findCjkFont();
    if (!font) throw new ExperimentFailed();
    const fonts = stageFontDir(font, dir);
    const headFrames = fps * introSeconds;
    const base = await frames('base.mp4');
    const a = audio ? await audioHash('base.mp4') : null;
    await ff(
      ...allowed,
      '-i',
      'base.mp4',
      '-map',
      '0:v:0',
      '-an',
      '-c:v',
      'copy',
      '-video_track_timescale',
      '90000',
      ...strip,
      'main.mp4',
    );
    await writeFile(
      join(dir, 'list.txt'),
      "file 'intro.mp4'\nduration " + introSeconds + "\nfile 'main.mp4'\n",
    );
    const output: Record<string, Uint8Array> = {};
    const ledger = [];
    const openings = new Set<string>();
    for (const [i, intro] of variants.entries()) {
      signal.throwIfAborted();
      const name = codes[i] + '.mp4';
      await writeFile(join(dir, 'text.ass'), titleCard(intro, w, h, font));
      const filter = assFilter('text.ass', fonts);
      await ff(
        '-f',
        'lavfi',
        '-i',
        'color=c=0x173535:s=' + w + 'x' + h + ':r=' + fps + ':d=' + introSeconds,
        '-an',
        '-vf',
        filter,
        '-c:v',
        'libx264',
        '-threads',
        '2',
        '-pix_fmt',
        'yuv420p',
        '-video_track_timescale',
        '90000',
        'intro.mp4',
      );
      await ff(
        '-protocol_whitelist',
        'file',
        '-f',
        'concat',
        '-safe',
        '1',
        '-i',
        'list.txt',
        ...(audio ? ['-itsoffset', String(introSeconds), ...allowed, '-i', 'base.mp4'] : []),
        '-map',
        '0:v:0',
        ...(audio ? ['-map', '1:a:0'] : []),
        '-c',
        'copy',
        ...strip,
        '-movflags',
        '+faststart',
        name,
      );
      requireValid((await stat(join(dir, name))).size < maxSource + 4 * 1024 * 1024);
      const all = await frames(name);
      const body = all.slice(headFrames);
      requireValid(body.length === base.length && body.every((x, j) => x === base[j]));
      const head = hash(all.slice(0, headFrames).join(''));
      requireValid(!openings.has(head));
      openings.add(head);
      const out = await probe(name);
      const video = out.find((s) => s.codec_type === 'video'),
        track = out.find((s) => s.codec_type === 'audio');
      requireValid(
        video &&
          +video.start_time === 0 &&
          rate(video.avg_frame_rate) === fps &&
          video.width === w &&
          video.height === h,
      );
      if (audio)
        requireValid(
          track && Math.abs(+track.start_time - introSeconds) < 0.05 && (await audioHash(name)) === a,
        );
      const file = await readFile(join(dir, name));
      output[name] = file;
      ledger.push({
        name,
        title: intro.title,
        motion: intro.motion,
        openingFrames: headFrames,
        copyFrames: body.length,
        openingHash: head,
        sha256: hash(file),
        modelCalls: 0,
        inferenceCost: 0,
      });
    }
    const manifest = {
      version: 1,
      source: hash(bytes),
      frames: base.length,
      sequence: hash(base.join('')),
      audioPackets: a,
      width: w,
      height: h,
      fps,
      openingSeconds: introSeconds,
      variants: ledger,
      notice:
        '内部对照。新增三张动态片头，主体和片尾逐帧一致。模型调用费用为零，本机合成、存储和既有成本未计入。',
    };
    output['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
    return { bytes: zipSync(output, { level: 0 }), manifest };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
