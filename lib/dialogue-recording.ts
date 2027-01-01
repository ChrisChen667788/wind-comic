import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveFFmpegPath } from './ffmpeg-bin';
import { readLocalMedia } from './handoff-media';
import { getDbDriver } from './db-driver';
import { listAssetsByType, createAsset, getAsset } from './repos/asset-repo';
import { storagePut, storePrivateWav } from './storage';
import { ACTIVE_TYPE, TAKE_TYPE, loadDialogueShots } from './voice-retake';
import { maxFrames, monoWav, RATE, readMono, renderDelivery } from './dialogue-timing';

export class RecordingError extends Error {
  constructor(
    message: string,
    readonly status = 422,
  ) {
    super(message);
  }
}
export async function decodeDialogue(bytes: Buffer, signal?: AbortSignal) {
  const wav = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE';
  const mp3 = bytes.toString('ascii', 0, 3) === 'ID3' || (bytes[0] === 255 && (bytes[1] & 224) === 224);
  if ((!wav && !mp3) || bytes.length > 16 * 1024 * 1024)
    throw new RecordingError('需使用 16 MB 以内的 WAV 或 MP3 原声。');
  try {
    const child = promisify(execFile)(
      resolveFFmpegPath(),
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'pipe',
        '-f',
        wav ? 'wav' : 'mp3',
        '-i',
        'pipe:0',
        '-map',
        '0:a:0',
        '-t',
        '61',
        '-vn',
        '-sn',
        '-dn',
        '-ar',
        String(RATE),
        '-ac',
        '1',
        '-f',
        's16le',
        'pipe:1',
      ],
      { encoding: 'buffer', timeout: 15000, maxBuffer: (maxFrames + RATE) * 2, signal },
    );
    child.child.stdin?.on('error', () => {}).end(bytes);
    const { stdout } = await child;
    if (stdout.byteLength > maxFrames * 2)
      throw new RecordingError('当前录音超过 60 秒。请切回「气口前原声」或选用不超过 60 秒的录音，再调整气口。');
    const pcm = readMono(stdout);
    if (pcm.length < RATE / 50) throw new Error('short');
    return pcm;
  } catch (error) {
    if (error instanceof RecordingError) throw error;
    throw new RecordingError('无法解码原声。请检查 FFmpeg 和音频，单句最长 60 秒。');
  }
}

function parsed(value: string | null | undefined) {
  try {
    return JSON.parse(value || 'null');
  } catch {
    return null;
  }
}

export async function currentRecording(projectId: string, shotNumber: number, signal?: AbortSignal) {
  if (!Number.isSafeInteger(shotNumber) || shotNumber < 1) throw new RecordingError('镜号无效。', 400);
  const [dialogue, active] = await Promise.all([
    loadDialogueShots(projectId),
    listAssetsByType(projectId, ACTIVE_TYPE),
  ]);
  const lines = dialogue.filter((l) => l.shotNumber === shotNumber);
  const rows = active.filter((r) => r.shot_number === shotNumber);
  if (lines.length !== 1 || rows.length !== 1)
    throw new RecordingError('请确认这一镜有唯一的对白和活动录音。', 409);
  const line = lines[0],
    row = rows[0];
  const data = parsed(row.data);
  if (
    typeof data?.text !== 'string' ||
    data.text.trim() !== line.text ||
    String(data.speaker || '').trim() !== line.speaker
  )
    throw new RecordingError('录音与当前对白或角色不一致，请先核对原声。', 409);
  const media = parsed(row.media_urls);
  const url = Array.isArray(media) && typeof media[0] === 'string' ? media[0] : '';
  const input = await readLocalMedia(url, signal);
  if (input.state !== 'ready') throw new RecordingError('仅支持项目中的本地录音，未下载外部文件。');
  const revision = createHash('sha256')
    .update(JSON.stringify([projectId, shotNumber, row.id, row.version, row.data, url]))
    .update(input.bytes)
    .digest('hex');
  const pcm = await decodeDialogue(input.bytes, signal);
  return { line, row, data, url, revision, pcm };
}

export async function saveDelivery(
  projectId: string,
  shotNumber: number,
  revision: string,
  marks: unknown,
  signal?: AbortSignal,
) {
  const source = await currentRecording(projectId, shotNumber, signal);
  if (source.revision !== revision) throw new RecordingError('原声已更新，请重新打开本句。', 409);
  let mix;
  try {
    mix = renderDelivery(source.pcm, marks);
  } catch (e) {
    throw new RecordingError((e as Error).message, 400);
  }
  if (!mix.marks.length) throw new RecordingError('请先添加气口。', 400);
  const localRecording = Boolean(source.data.manual || source.data.localRecording);
  const wav = Buffer.from(monoWav(mix.pcm));
  const saved = localRecording ? await storePrivateWav(wav) : await storagePut(wav, 'audio/wav', '.wav');
  const { line, data, row, url } = source;
  const result = await getDbDriver().transaction(async (tx) => {
    const check = await getAsset(row.id, tx);
    if (
      !check ||
      check.project_id !== projectId ||
      check.type !== ACTIVE_TYPE ||
      check.shot_number !== shotNumber ||
      check.version !== row.version ||
      check.media_urls !== row.media_urls ||
      check.data !== row.data
    )
      throw new RecordingError('原声已更新，请重新打开本句。', 409);
    // The first active take may never have had a history row. Keep it selectable for an explicit undo.
    const originalId = 'original-' + revision;
    if (!data.adoptedTakeId && !(await getAsset(originalId, tx))) {
      await createAsset(
        {
          projectId,
          id: originalId,
          type: TAKE_TYPE,
          shotNumber,
          name: '气口前原声 · 镜 ' + shotNumber,
          data: {
            ...data,
            durationSec: Math.round((source.pcm.length * 1000) / RATE) / 1000,
            deliveryLabel: '气口前原声',
          },
          mediaUrls: [url],
          version: 1,
        },
        tx,
      );
    }
    return createAsset(
      {
        projectId,
        type: TAKE_TYPE,
        shotNumber,
        name: '气口 · 镜 ' + shotNumber,
        data: {
          text: line.text,
          speaker: line.speaker,
          voiceId: data.voiceId,
          emotion: data.emotion,
          provider: data.provider,
          durationSec: mix.durationMs / 1000,
          ...(localRecording ? { localRecording: true } : {}),
          deliveryLabel: '气口版',
          delivery: {
            revision,
            marks: mix.marks,
            subtitleEndMs: mix.durationMs,
            offsetMs: data.manual?.offsetMs ?? data.delivery?.offsetMs ?? 0,
          },
        },
        mediaUrls: [saved.url],
        version: 1,
      },
      tx,
    );
  });
  return { id: result.id, durationMs: mix.durationMs };
}
