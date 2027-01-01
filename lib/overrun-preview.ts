import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { currentRecording, RecordingError } from './dialogue-recording';
import { monoWav, RATE } from './dialogue-timing';
import { readLocalMedia } from './handoff-media';
import { runFfmpeg } from './ffmpeg-bin';
import { measureOverrun, type CueWindow } from './dialogue-overrun';
import { listAssetsByType, createAsset } from './repos/asset-repo';
import { pickScriptAsset } from './script-asset';
import { ACTIVE_TYPE } from './voice-retake';
function parse(s?: string | null) {
  try {
    return JSON.parse(s || 'null');
  } catch {
    return null;
  }
}

export async function overrunReview(projectId: string, shot: number, signal?: AbortSignal) {
  const [source, scripts, voices, videos] = await Promise.all([
    currentRecording(projectId, shot, signal),
    listAssetsByType(projectId, 'script'),
    listAssetsByType(projectId, ACTIVE_TYPE),
    listAssetsByType(projectId, 'video'),
  ]);
  const shots = parse(pickScriptAsset(scripts).row?.data)?.shots;
  if (!Array.isArray(shots)) throw new RecordingError('需要带镜长的项目主稿。', 409);
  const offsets = new Map<number, number>();
  for (const r of voices) {
    if (r.shot_number == null) continue;
    if (offsets.has(r.shot_number)) throw new RecordingError('同一镜有多份活动录音，请先确认。', 409);
    const meta = parse(r.data);
    offsets.set(r.shot_number, meta?.manual?.offsetMs ?? meta?.delivery?.offsetMs ?? 0);
  }
  const sequence: CueWindow[] = shots.map((s) => ({
    shot: s.shotNumber,
    durationMs: Math.round(Number(s.duration ?? 5) * 1000),
    speaker: String(s.characters?.[0] || s.character || '').trim(),
    dialogue: String(s.dialogue || ''),
    offsetMs: offsets.get(s.shotNumber) ?? 0,
  }));
  let plan;
  try {
    plan = measureOverrun(sequence, shot, Math.ceil((source.pcm.length * 1000) / RATE));
  } catch {
    throw new RecordingError('请检查镜号、时长或补录入点。', 409);
  }
  const video = videos
    .filter((v) => v.shot_number === shot)
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)) || b.id.localeCompare(a.id))[0];
  const media = parse(video?.media_urls);
  const url = Array.isArray(media) && typeof media[0] === 'string' ? media[0] : '';
  const revision = createHash('sha256')
    .update(JSON.stringify([sequence, source.revision, video?.id, video?.version, url]))
    .digest('hex');
  const report = {
    ...plan,
    revision,
    speaker: source.line.speaker,
    text: source.line.text,
    localVideo: url.startsWith('/api/serve-file?'),
  };
  return { report, pcm: source.pcm, url };
}

export async function extendPreview(input: Awaited<ReturnType<typeof overrunReview>>, signal?: AbortSignal) {
  const { pcm, report, url } = input;
  if (report.overMs <= 0) throw new RecordingError('录音未超出预计镜长。');
  const local = await readLocalMedia(url, signal);
  if (local.state !== 'ready' || local.bytes.toString('ascii', 4, 8) !== 'ftyp')
    throw new RecordingError('此镜需要本地可读的 MP4 画面。');
  const dir = await mkdtemp(join(tmpdir(), 'dialogue-cut-'));
  try {
    const video = join(dir, 'source.mp4'),
      audio = join(dir, 'take.wav'),
      output = join(dir, 'preview.mp4');
    await writeFile(video, local.bytes, { mode: 0o600 });
    await writeFile(audio, monoWav(pcm), { mode: 0o600 });
    signal?.throwIfAborted();
    const duration = (report.durationMs / 1000).toFixed(3);
    // Keep the complete voice track. Trimming applies only to the original picture, before padding.
    await runFfmpeg(
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-f',
        'mov',
        '-i',
        video,
        '-f',
        'wav',
        '-i',
        audio,
        '-map',
        '0:V:0',
        '-map',
        '1:a:0',
        '-sn',
        '-dn',
        '-map_metadata',
        '-1',
        '-map_chapters',
        '-1',
        '-vf',
        'setpts=PTS-STARTPTS,trim=duration=' +
          duration +
          ',fps=25,scale=640:640:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,tpad=stop_mode=clone:stop_duration=61',
        '-t',
        (Math.ceil(report.voiceMs / 40) * 0.04).toFixed(3),
        '-threads',
        '2',
        '-c:v',
        'libx264',
        '-crf',
        '21',
        '-preset',
        'veryfast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        output,
      ],
      { timeoutMs: 45000 },
    );
    signal?.throwIfAborted();
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function saveOverrun(
  projectId: string,
  report: Awaited<ReturnType<typeof overrunReview>>['report'],
  choice: unknown,
  copy: unknown,
) {
  if (choice !== 'keep' && choice !== 'rewrite' && choice !== 'extend')
    throw new RecordingError('请选择处理方式。', 400);
  const draft = typeof copy === 'string' ? copy.trim() : '';
  if (choice === 'rewrite' && (!draft || draft === report.text || draft.length > 500))
    throw new RecordingError('请提供与原文不同的短稿，最多 500 字。', 400);
  if (choice === 'extend' && (!report.localVideo || report.overMs <= 0))
    throw new RecordingError('请先核对画面和超时时长。', 400);
  const entry = await createAsset({
    projectId,
    type: 'dialogue-cut-note',
    shotNumber: report.shot,
    name: '对白剪辑建议 · 镜 ' + report.shot,
    data: { ...report, choice, ...(choice === 'rewrite' ? { draft } : {}) },
  });
  return { id: entry.id };
}
