import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveFFmpegPath, resolveFFprobePath } from './ffmpeg-bin';
import { readLocalMedia } from './handoff-media';

const run = promisify(execFile);
type Edge = 'first' | 'last' | number | { atSec: number };
type Probe = { streams?: { time_base?: string }[]; frames?: { best_effort_timestamp?: number }[] };
export function cutTiming(probe: Probe, edge: Edge) {
  const base = probe.streams?.[0]?.time_base ?? '';
  const frames = probe.frames ?? [];
  let ordinal = typeof edge === 'number' ? edge : edge === 'first' ? 0 : frames.length - 1;
  if (typeof edge === 'object') {
    if (!Number.isFinite(edge.atSec) || edge.atSec < 0) return null;
    const t0 = frames[0]?.best_effort_timestamp;
    const [n, d] = base.split('/').map(Number);
    if (t0 == null || !Number.isSafeInteger(t0) || !(n > 0 && d > 0)) return null;
    // A strip timestamp is not a source frame number. Find the decoded frame displayed at that time.
    for (let i = 0; i < frames.length; i++) {
      const tick = frames[i].best_effort_timestamp;
      if (tick == null || !Number.isSafeInteger(tick) || tick < t0) return null;
      if (((tick - t0) * n) / d > edge.atSec + 1e-7) {
        ordinal = Math.max(0, i - 1);
        break;
      }
    }
  }
  if (!Number.isSafeInteger(ordinal) || ordinal < 0 || ordinal >= frames.length) return null;
  const start = frames[0]?.best_effort_timestamp;
  const pts = frames[ordinal]?.best_effort_timestamp;
  if (
    !/^[1-9]\d*\/[1-9]\d*$/.test(base) ||
    start == null ||
    pts == null ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(pts) ||
    pts < start
  )
    return null;
  const [num, den] = base.split('/').map(Number);
  if (!Number.isSafeInteger(num) || !Number.isSafeInteger(den) || !Number.isSafeInteger((pts - start) * num))
    return null;
  return { ordinal, pts, base, seconds: ((pts - start) * num) / den };
}
type Picture =
  | {
      state: 'ready';
      image: string;
      digest?: string;
      count?: number;
      timing: NonNullable<ReturnType<typeof cutTiming>>;
    }
  | { state: 'missing' | 'external' | 'too-large' | 'unsupported' };
export async function decodedPicture(
  url: string,
  edge: Edge,
  signal: AbortSignal,
  revision = false,
): Promise<Picture> {
  const source = await readLocalMedia(url, signal);
  if (source.state !== 'ready') return source;
  if (source.bytes.toString('ascii', 4, 8) !== 'ftyp') return { state: 'unsupported' };
  const dir = await mkdtemp(path.join(tmpdir(), 'wc-cut-'));
  try {
    const file = path.join(dir, 'cut.mp4');
    await writeFile(file, source.bytes, { flag: 'wx', mode: 0o600 });
    const args = ['-v', 'error', '-threads', '1', '-protocol_whitelist', 'file', '-f', 'mov', '-i', file];
    const { stdout, stderr } = await run(
      resolveFFprobePath(),
      [
        ...args,
        '-select_streams',
        'V:0',
        '-show_entries',
        'frame=best_effort_timestamp:stream=time_base',
        '-of',
        'json',
      ],
      { timeout: 20000, signal, maxBuffer: 4 * 1024 * 1024 },
    );
    const probe: Probe = JSON.parse(stdout);
    const timing = cutTiming(probe, edge);
    if (!timing || stderr.trim()) return { state: 'unsupported' };
    // Count decoded display frames from this stream. Seeking by seconds or using an average frame rate would miss VFR edges.
    const result = await run(
      resolveFFmpegPath(),
      [
        '-nostdin',
        '-xerror',
        ...args,
        '-map',
        '0:V:0',
        '-vf',
        'select=eq(n\\,' + timing.ordinal + '),scale=480:480:force_original_aspect_ratio=decrease',
        '-frames:v',
        '1',
        '-map_metadata',
        '-1',
        '-threads',
        '1',
        '-f',
        'image2pipe',
        '-c:v',
        'mjpeg',
        'pipe:1',
      ],
      { timeout: 20000, signal, maxBuffer: 1024 * 1024, encoding: 'buffer' },
    );
    if (!result.stdout.length) return { state: 'unsupported' };
    return {
      state: 'ready',
      image: 'data:image/jpeg;base64,' + result.stdout.toString('base64'),
      timing,
      ...(revision
        ? { digest: createHash('sha256').update(source.bytes).digest('hex'), count: probe.frames?.length }
        : {}),
    };
  } catch {
    signal.throwIfAborted();
    return { state: 'unsupported' };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
