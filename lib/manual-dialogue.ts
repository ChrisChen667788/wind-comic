import { createHash } from 'node:crypto';
import { currentRecording, decodeDialogue, RecordingError } from './dialogue-recording';
import { maxFrames, monoWav, RATE } from './dialogue-timing';
import { storePrivateWav } from './storage';
import { getDbDriver } from './db-driver';
import { createAsset, getAsset } from './repos/asset-repo';
import { recordConsent } from './repos/consent-log-repo';
import { ACTIVE_TYPE, TAKE_TYPE, loadDialogueShots } from './voice-retake';

export const maxUpload = 16 * 1024 * 1024;
export const manualDeclaration = '我有权将这段录音用于本项目的对白替换，不授权声音克隆。';

export function applyOffset(pcm: Int16Array, offsetMs: number) {
  if (!Number.isSafeInteger(offsetMs) || offsetMs < 0 || offsetMs > 10000)
    throw new RecordingError('入点须为 0 至 10000 毫秒。', 400);
  const frames = offsetMs * (RATE / 1000);
  if (pcm.length + frames > maxFrames) throw new RecordingError('录音加上入点超过 60 秒，请先剪辑。');
  const aligned = new Int16Array(pcm.length + frames);
  aligned.set(pcm, frames);
  return aligned;
}
export async function importManual(input: {
  projectId: string;
  owner: string;
  shotNumber: number;
  revision: string;
  offsetMs: number;
  bytes: Buffer;
  signal?: AbortSignal;
}) {
  const { projectId, owner, shotNumber, offsetMs, bytes, revision, signal } = input;
  const source = await currentRecording(projectId, shotNumber, signal);
  if (source.revision !== revision) throw new RecordingError('活动录音已变化，请重新核对。', 409);
  const pcm = applyOffset(await decodeDialogue(bytes, signal), offsetMs);
  const { line, row, url, data } = source;
  const id = await recordConsent({
    userId: owner,
    action: 'dialogue_replacement',
    purpose: 'project:' + projectId + '/shot:' + shotNumber,
    ownerDeclaration: manualDeclaration,
  });
  signal?.throwIfAborted();
  const audio = await storePrivateWav(Buffer.from(monoWav(pcm)));
  const active = await loadDialogueShots(projectId);
  const lines = active.filter((s) => s.shotNumber === shotNumber);
  if (lines.length !== 1 || lines[0].text !== line.text || lines[0].speaker !== line.speaker)
    throw new RecordingError('对白或角色已变化，请重新核对。', 409);
  const previousId = 'before-manual-' + revision;
  return getDbDriver().transaction(async (tx) => {
    const previous = await getAsset(row.id, tx);
    if (
      !previous ||
      previous.project_id !== projectId ||
      previous.type !== ACTIVE_TYPE ||
      previous.shot_number !== shotNumber ||
      previous.version !== row.version ||
      previous.data !== row.data ||
      previous.media_urls !== row.media_urls
    )
      throw new RecordingError('活动录音已变化，请重新核对。', 409);
    // Explicit undo is a separate local history row; it does not depend on the new recording still existing.
    if (!(await getAsset(previousId, tx))) {
      await createAsset(
        {
          projectId,
          type: TAKE_TYPE,
          shotNumber,
          id: previousId,
          name: '补录前原声 · 镜 ' + shotNumber,
          data: {
            ...data,
            deliveryLabel: '补录前原声',
            durationSec: Math.round((source.pcm.length * 1000) / RATE) / 1000,
            originalFor: revision,
          },
          mediaUrls: [url],
        },
        tx,
      );
    }
    const take = await createAsset(
      {
        projectId,
        type: TAKE_TYPE,
        shotNumber,
        name: '真人补录 · 镜 ' + shotNumber,
        data: {
          text: line.text,
          speaker: line.speaker,
          provider: 'manual',
          deliveryLabel: '真人补录 · +' + offsetMs + ' ms',
          durationSec: Math.round((pcm.length * 1000) / RATE) / 1000,
          manual: {
            previousId,
            consentId: id,
            offsetMs,
            sourceDigest: createHash('sha256').update(bytes).digest('hex'),
            key: audio.key,
          },
        },
        mediaUrls: [audio.url],
      },
      tx,
    );
    return { takeId: take.id, previousId, offsetMs };
  });
}
