import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import sharp from 'sharp';
import { resolveFFprobePath } from './ffmpeg-bin';
import { applyTrackEdits } from './timeline-tracks';
import type { HandoffIndex } from './handoff-format';
import { getDbDriver, type DbExecutor } from './db-driver';
import { storagePut, type StoragePutResult } from './storage';
import { createAsset } from './repos/asset-repo';
import { createProject } from './repos/project-repo';
import { checkHandoff, HandoffCheckError } from './handoff-check';

export const types = { webp: 'image/webp', mp4: 'video/mp4', mp3: 'audio/mpeg', wav: 'audio/wav' };
export type Extension = keyof typeof types;

export async function verifyMedia(ext: Extension, bytes: Buffer, signal?: AbortSignal) {
  if (ext === 'webp') {
    if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP')
      throw new HandoffCheckError('corrupt');
    const file = sharp(bytes, { limitInputPixels: 24_000_000 });
    const info = await file.metadata();
    if (info.format !== 'webp' || (info.pages ?? 1) > 1) throw new HandoffCheckError('corrupt');
    await file.resize(1, 1).toBuffer();
    return;
  }
  // Force a media demuxer and a single input pipe. The probe has no file or network protocol.
  const probe = resolveFFprobePath();
  await new Promise<void>((resolve, reject) => {
    const fail = () => reject(new HandoffCheckError('corrupt'));
    const child = execFile(
      probe,
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'pipe',
        '-f',
        ext === 'mp4' ? 'mov' : ext,
        '-i',
        'pipe:0',
        '-show_entries',
        'stream=codec_type,codec_name',
        '-of',
        'json',
      ],
      { timeout: 10_000, signal, maxBuffer: 64 * 1024 },
      (err, stdout) => {
        if (err) return fail();
        try {
          const streams = JSON.parse(stdout).streams;
          if (
            !Array.isArray(streams) ||
            !streams.length ||
            streams.length > 2 ||
            !streams.every((s) => s.codec_name && ['audio', 'video'].includes(s.codec_type))
          )
            return fail();
          resolve();
        } catch {
          fail();
        }
      },
    );
    child.stdin?.on('error', () => {}); // ffprobe may stop reading once it identifies the streams.
    child.stdin?.end(bytes);
  });
}

export async function restoreHandoff(input: Uint8Array, userId: string, signal?: AbortSignal) {
  const { index, files } = await checkHandoff(input, signal);
  const toStore = new Map<string, { ext: Extension; bytes: Buffer }>();
  for (const [name, data] of files) {
    signal?.throwIfAborted();
    const ext = name.slice(name.lastIndexOf('.') + 1) as Extension;
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    try {
      await verifyMedia(ext, bytes, signal);
    } catch {
      throw new HandoffCheckError('corrupt');
    }
    toStore.set(name, { ext, bytes });
  }
  signal?.throwIfAborted();
  // Persist by content hash using the configured driver. Do not remove objects on failure:
  // another project may already refer to exactly the same file.
  const saved = new Map<string, Pick<StoragePutResult, 'url'>>();
  for (const [name, { ext, bytes }] of toStore) {
    signal?.throwIfAborted();
    const result = await storagePut(bytes, types[ext], '.' + ext);
    saved.set(name, result);
  }
  return getDbDriver().transaction((tx) => createHandoffCopy(index, saved, userId, tx, signal));
}

export async function createHandoffCopy(
  index: HandoffIndex,
  saved: ReadonlyMap<string, Pick<StoragePutResult, 'url'>>,
  userId: string,
  tx: DbExecutor,
  signal?: AbortSignal,
) {
  const title = index.title.trim() || '交接项目';
  const shots = index.shots.map((s) => ({
    shotNumber: s.number,
    shotId: 'shot-' + randomUUID(),
    duration: s.duration,
    sceneDescription: s.description,
    dialogue: s.dialogue,
    characters: s.characters,
    action: s.action,
    emotion: '',
  }));
  const descriptions = new Map(shots.map((s) => [s.shotNumber, s.sceneDescription]));
  signal?.throwIfAborted();
  const project = await createProject({ userId, title, description: index.synopsis }, tx);
  const projectId = project.id;
  await createAsset(
    { projectId, type: 'script', name: '剧本', data: { title, synopsis: index.synopsis, shots } },
    tx,
  );
  if (index.version === 2) {
    await applyTrackEdits(
      projectId,
      index.subtitleEdits.map((edit) => ({
        trackType: 'subtitle' as const,
        segmentKey: 'subtitle-shot-' + edit.shot,
        muted: edit.muted,
        startOffsetSec: edit.offset ?? undefined,
        durationOverrideSec: edit.duration ?? undefined,
        customText: edit.text ?? undefined,
      })),
      tx,
    );
  }
  let missing = 0;
  for (const m of index.media) {
    signal?.throwIfAborted();
    const stored = m.state === 'ready' ? saved.get(m.file) : undefined;
    if (!stored?.url) missing++;
    const description = m.shot == null ? '' : descriptions.get(m.shot) || '';
    // Missing videos must never be interpreted as a playable version.
    if (!stored?.url && !['character', 'prop', 'scene', 'storyboard'].includes(m.kind)) continue;
    await createAsset(
      {
        projectId,
        type: m.kind,
        name: m.name || m.kind + (m.shot ? ' ' + m.shot : ''),
        shotNumber: m.shot,
        mediaUrls: stored?.url ? [stored.url] : [],
        persistentUrl: stored?.url ?? null,
        data: { description, handoffState: m.state },
      },
      tx,
    );
  }
  signal?.throwIfAborted();
  return { projectId, shots: shots.length, files: saved.size, missing };
}
