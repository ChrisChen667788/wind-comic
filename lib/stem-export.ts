import { createHash } from 'node:crypto';
import { zipSync } from 'fflate';
import {
  type StemOffer,
  type Stem,
  type StemLanguage,
  type StemSource,
  stemOrder,
  stemNames,
  spokenLanguage,
} from './audio-stems';
import { listProjectAssets } from './repos/asset-repo';
import { getProjectLanguage } from './repos/project-repo';
import { projectTracks } from './repos/audio-measure';
import { buildHandoff } from './project-handoff';
import { seasonSubtitles } from './season-delivery';
import { pickScriptAsset } from './script-asset';
import { decodeMixSource, stereoWave } from './mix-preview';
import { mixRate } from './project-mix';
import type { RightsUse } from './asset-rights';

export class StemError extends Error {
  constructor(
    message: string,
    readonly status = 422,
  ) {
    super(message);
  }
}
const hash = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const kinds: Record<string, Stem> = {
  'shot-audio': 'dialogue',
  voice: 'dialogue',
  sfx: 'ambience',
  music: 'music',
};
function parsed(data?: string) {
  try {
    return JSON.parse(data || '{}') ?? {};
  } catch {
    return {};
  }
}
export async function describeStems(id: string, purpose: RightsUse, signal: AbortSignal) {
  const [assets, lang, { tracks, inputs }] = await Promise.all([
    listProjectAssets(id),
    getProjectLanguage(id),
    projectTracks(id, purpose),
  ]);
  const script = parsed(
    pickScriptAsset(
      assets.filter((r) => r.type === 'script').sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
    ).row?.data,
  );
  if (
    !Array.isArray(script.shots) ||
    !script.shots.length ||
    script.shots.some((s: any) => !s || !Number.isFinite(s.duration) || s.duration <= 0 || s.duration > 180)
  )
    throw new StemError('请先确认剧本的每镜时长。');
  const { index } = await buildHandoff(id, assets, false, signal, true);
  const durationMs = index.shots.reduce((total, s) => total + Math.round(s.duration * 1000), 0);
  if (durationMs < 1 || durationMs > 180000) throw new StemError('请按 3 分钟以内的片段交付。');
  const subtitles = seasonSubtitles(index);
  const language = spokenLanguage(lang) ? lang : 'und';
  const sources: StemSource[] = [];
  const gaps: string[] = [];
  for (const t of tracks) {
    if (!Object.hasOwn(kinds, t.kind)) continue;
    const kind = kinds[t.kind];
    const input = inputs.get(t.ref);
    const data = parsed(input?.data);
    const offset = data.manual?.offsetMs ?? data.delivery?.offsetMs ?? 0;
    let issue = t.issue;
    if (!issue) {
      if (t.startMs === null) issue = '无法确定镜头起点';
      else if (data.manual || data.provider === 'manual' || data.localRecording)
        issue = '本地补录未获交付许可';
      else if (!Number.isSafeInteger(offset) || offset < 0 || offset > 60000) issue = '录音入点无效';
      else if (t.kind === 'shot-audio' && t.shot == null) issue = '对白未绑定镜头';
    }
    sources.push({
      kind,
      ref: t.ref,
      startMs: t.startMs,
      shot: t.shot,
      name: t.name,
      issue,
      entryMs: issue ? 0 : offset,
    });
  }
  for (const shot of index.shots)
    if (shot.dialogue.trim() && !sources.some((s) => s.kind === 'dialogue' && s.shot === shot.number))
      gaps.push('镜 ' + shot.number + ' 缺少对白录音');
  const revision = hash(
    JSON.stringify([id, purpose, lang, durationMs, sources, subtitles, tracks.map((t) => t.revision)]),
  );
  const offer: StemOffer = {
    revision,
    purpose,
    language,
    sources,
    captions: !!subtitles.trim(),
    shots: index.shots.map((s) => s.number),
    withheld: index.withheld,
    gaps,
  };
  return { offer, inputs, subtitles, durationMs };
}
type Row = {
  kind: Stem;
  shot: number | null;
  sourceFrame: number | null;
  entryFrame?: number;
  frames?: number;
  issue?: string;
};
type Placed = { start: number; pcm: Int16Array };
export function combineStem(rows: Placed[], frames: number) {
  if (!rows.length) return null;
  const samples = new Int32Array(frames * 2);
  for (const r of rows) {
    if (
      !Number.isSafeInteger(r.start) ||
      r.start < 0 ||
      r.pcm.length % 2 ||
      !r.pcm.length ||
      r.start * 2 + r.pcm.length > samples.length
    )
      throw new StemError('音轨超出交付范围。');
    for (let i = 0; i < r.pcm.length; i++) samples[r.start * 2 + i] += r.pcm[i];
  }
  let peak = 0;
  for (const n of samples) peak = Math.max(peak, Math.abs(n));
  if (!peak) return null;
  const gain = peak > 32768 || (peak === 32768 && samples.includes(32768)) ? 32767 / peak : 1;
  return { gain, bytes: stereoWave(Int16Array.from(samples, (n) => Math.round(n * gain))) };
}
export async function packStems(
  ctx: Awaited<ReturnType<typeof describeStems>>,
  selected: string[],
  language: StemLanguage,
  signal: AbortSignal,
) {
  const { offer, inputs, subtitles } = ctx;
  const keep = new Set(selected);
  if (
    !keep.size ||
    keep.size > 128 ||
    keep.size !== selected.length ||
    selected.some((ref) => !offer.sources.some((s) => s.ref === ref && !s.issue))
  )
    throw new StemError('请重新选择可交付音轨。', 409);
  const files: Record<string, Uint8Array> = {};
  const rows: Row[] = [],
    missing = [...offer.gaps],
    parts: Record<Stem, Placed[]> = { dialogue: [], ambience: [], music: [] };
  const stems: {
    kind: Stem;
    path: string;
    gain: number;
    frames: number;
    startFrame: number;
    sha256: string;
  }[] = [];
  let frames = ctx.durationMs * 48,
    totalBytes = 0;
  for (const s of offer.sources) {
    signal.throwIfAborted();
    const start = s.startMs == null ? null : s.startMs * 48;
    const row: Row = { kind: s.kind, shot: s.shot, sourceFrame: start };
    rows.push(row);
    if (s.issue || !keep.has(s.ref) || start === null) {
      row.issue = s.issue || '未选择';
      continue;
    }
    try {
      const pcm = await decodeMixSource(inputs.get(s.ref)!.url, 180, signal);
      if (!pcm.some((n) => n !== 0)) {
        row.issue = '整段静音';
        continue;
      }
      if (s.entryMs * 48 >= pcm.length / 2) {
        row.issue = '录音入点超出素材';
        continue;
      }
      if (start + pcm.length / 2 > 180 * mixRate) throw new StemError('素材尾部超过 3 分钟，请分段导出。');
      totalBytes += pcm.byteLength;
      if (totalBytes > 96 * 1024 * 1024) throw new StemError('音轨合计超出内存上限，请减少选择。');
      frames = Math.max(frames, start + pcm.length / 2);
      parts[s.kind].push({ start, pcm });
      row.entryFrame = start + s.entryMs * 48;
      row.frames = pcm.length / 2;
    } catch (e) {
      signal.throwIfAborted();
      if (e instanceof StemError) throw e;
      row.issue = '文件丢失或无法解码';
    }
  }
  for (const kind of stemOrder) {
    const result = combineStem(parts[kind], frames);
    if (!result) {
      missing.push(stemNames[kind] + '无可交付音轨');
      continue;
    }
    const path = kind + '.wav';
    files[path] = result.bytes;
    stems.push({ kind, path, gain: result.gain, frames, startFrame: 0, sha256: hash(result.bytes) });
  }
  if (offer.captions) files['subtitles.srt'] = Buffer.from(subtitles);
  else missing.push('没有可用字幕');
  const manifest = {
    format: 'wind-comic/audio-stems',
    version: 1,
    purpose: offer.purpose,
    rate: mixRate,
    channels: 2,
    bitDepth: 16,
    frames,
    dialogueLanguage: language,
    subtitleLanguage: offer.language,
    subtitles: offer.captions ? 'subtitles.srt' : null,
    stems,
    inputs: rows,
    missing,
    withheld: offer.withheld,
  };
  files['manifest.json'] = Buffer.from(JSON.stringify(manifest, null, 2));
  files['README.txt'] = Buffer.from(
    '请从同一零点导入全部 WAV。每帧含左右声道各一个样本。sourceFrame 是原件在时间线的起点，entryFrame 已包含录音前导留白，导入时不需要再偏移。gain 是叠加后为防止溢出统一采用的增益。\n缺项见 manifest.json 的 missing 和 inputs。字幕独立保留剧本修订。\n',
  );
  return { zip: zipSync(files, { level: 0 }), manifest };
}
