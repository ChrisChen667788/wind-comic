import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveFFmpegPath, resolveFFprobePath } from './ffmpeg-bin';
import { readLocalMedia } from './handoff-media';
import { projectTextFilter } from './project-handoff';
import { listAssetsByType, type AssetRow } from './repos/asset-repo';
import { pickScriptAsset } from './script-asset';
import { loadVoiceCast } from './voice-cast';
import { getDbDriver } from './db-driver';

const run = promisify(execFile);
function parse(raw?: string | null) {
  try {
    return JSON.parse(raw || 'null');
  } catch {
    return null;
  }
}
function recent(rows: AssetRow[]) {
  return rows
    .slice()
    .sort(
      (a, b) => b.updated_at.localeCompare(a.updated_at) || b.version - a.version || b.id.localeCompare(a.id),
    );
}
export function finalSource(rows: AssetRow[]) {
  const row = recent(rows.filter((r) => r.type === 'final_video'))[0];
  if (!row) return '';
  const urls = parse(row.media_urls);
  return (
    row.persistent_url || (Array.isArray(urls) ? urls.find((u) => typeof u === 'string' && u) : '') || ''
  );
}
type Edge = 'first' | 'last';
type Probe = { streams?: { time_base?: string }[]; frames?: { best_effort_timestamp?: number }[] };
export function cutTiming(probe: Probe, edge: Edge) {
  const base = probe.streams?.[0]?.time_base ?? '';
  const frames = probe.frames ?? [];
  const ordinal = edge === 'first' ? 0 : frames.length - 1;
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
  | { state: 'ready'; image: string; timing: NonNullable<ReturnType<typeof cutTiming>> }
  | { state: 'missing' | 'external' | 'too-large' | 'unsupported' };
async function picture(url: string, edge: Edge, signal: AbortSignal): Promise<Picture> {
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
    const timing = cutTiming(JSON.parse(stdout), edge);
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
    return { state: 'ready', image: 'data:image/jpeg;base64,' + result.stdout.toString('base64'), timing };
  } catch {
    signal.throwIfAborted();
    return { state: 'unsupported' };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
type Line = { number: number; dialogue: string; speaker: string; voice: string; recorded: string };
async function dialogue(id: string, edge: Edge): Promise<Line | null> {
  const script = pickScriptAsset(recent(await listAssetsByType(id, 'script'))).row;
  let shots = parse(script?.data)?.shots;
  if (!Array.isArray(shots)) {
    const row = await getDbDriver().get<{ script_data: string }>(
      'SELECT script_data FROM projects WHERE id=?',
      [id],
    );
    shots = parse(row?.script_data)?.shots;
  }
  if (!Array.isArray(shots)) return null;
  const lines = shots.filter(
    (s) =>
      Number.isSafeInteger(s?.shotNumber) &&
      s.shotNumber > 0 &&
      typeof s.dialogue === 'string' &&
      s.dialogue.trim(),
  );
  const s = edge === 'first' ? lines[0] : lines.at(-1);
  if (!s) return null;
  const safe = projectTextFilter(() => {});
  const speaker = safe((Array.isArray(s.characters) && s.characters[0]) || s.character, 160).trim();
  const [audio, ov, cast] = await Promise.all([
    listAssetsByType(id, 'shot-audio'),
    listAssetsByType(id, 'voice-overrides'),
    loadVoiceCast(id),
  ]);
  const recorded = parse(recent(audio).find((a) => a.shot_number === s.shotNumber)?.data);
  const overrides = parse(recent(ov)[0]?.data)?.overrides;
  const read = (values: unknown) =>
    speaker && values && typeof values === 'object' && Object.hasOwn(values, speaker)
      ? safe((values as Record<string, unknown>)[speaker], 160)
      : '';
  return {
    number: s.shotNumber,
    dialogue: safe(s.dialogue),
    speaker,
    voice: read(overrides) || read(cast),
    recorded: safe(recorded?.voiceId, 160),
  };
}
export async function reviewEdge(id: string, number: number, edge: Edge, signal: AbortSignal) {
  const url = finalSource(await listAssetsByType(id, 'final_video'));
  const line = await dialogue(id, edge);
  return { number, edge, line, picture: await picture(url, edge, signal) };
}
export type ReviewEdge = Awaited<ReturnType<typeof reviewEdge>>;
