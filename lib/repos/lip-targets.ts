import { createHash } from 'node:crypto';
import type { ScriptShot } from '@/types/agents';
import { pickScriptAsset } from '../script-asset';
import { stateLabels } from '../asset-rights';
import { inventorySources, InventoryTooLarge } from '../project-inventory';
import { inspectTarget, type LipTarget } from '../lip-targets';
import { listAssetsByType, listLatestStoryboards, type AssetRow } from './asset-repo';
import { projectAttachment, projectRights } from './asset-rights';

function parse(text?: string) {
  try {
    return JSON.parse(text || '{}') ?? {};
  } catch {
    return {};
  }
}

// Read the same board, attachment slot and audio version as the rights register.
// The revision binds an owner's confirmation to this particular cut, never to a shot number alone.
export async function readLipReview(project: string) {
  const [scripts, boards, tracks, registry] = await Promise.all([
    listAssetsByType(project, 'script'),
    listLatestStoryboards(project),
    listAssetsByType(project, 'shot-audio'),
    projectRights(project, 'internal').catch((error) => {
      if (error instanceof InventoryTooLarge) return null;
      throw error;
    }),
  ]);
  const script = pickScriptAsset(scripts).row;
  const value = parse(script?.data).shots;
  const shots: ScriptShot[] = Array.isArray(value) ? value.filter((s) => s && typeof s === 'object') : [];
  const rights = new Map(registry?.rows.map((row) => [row.ref, row]));
  const byShot = new Map(boards.map((b) => [b.shot_number, b]));
  const audio = new Map<number, AssetRow | null>();
  for (const row of tracks)
    if (row.shot_number != null) audio.set(row.shot_number, audio.has(row.shot_number) ? null : row);
  const seen = new Set<number>(),
    duplicate = new Set<number>();
  for (const s of shots) {
    if (seen.has(s.shotNumber)) duplicate.add(s.shotNumber);
    seen.add(s.shotNumber);
  }
  let cursor = 0;
  const targets: LipTarget[] = [];
  for (const s of shots) {
    const start = cursor;
    cursor += Math.round(
      (s.duration && Number.isFinite(s.duration) && s.duration > 0 ? s.duration : 3) * 1000,
    );
    if (typeof s.dialogue !== 'string' || !s.dialogue.trim()) continue;
    const n = s.shotNumber,
      board = byShot.get(n),
      track = audio.get(n);
    const a = parse(track?.data);
    const row = inspectTarget(
      s,
      start,
      cursor,
      track
        ? {
            durationSec: a.durationSec,
            text: a.text,
            speaker: a.speaker,
            offsetMs: a.manual?.offsetMs ?? a.delivery?.offsetMs,
            localOnly: !!(a.localRecording || a.manual || a.provider === 'manual'),
          }
        : undefined,
    );
    if (!Number.isSafeInteger(n) || n < 1 || duplicate.has(n)) row.problems.push('请修正重复或无效的镜号。');
    if (!registry) row.problems.push('授权清单过长，请先整理素材。');
    const stamps: unknown[] = [];
    function attachment(asset: AssetRow | undefined | null, label: string) {
      const src = asset && inventorySources(asset)[0];
      if (!asset || !src) {
        row.problems.push(asset === null ? '存在多份生效配音，请先确定使用哪一条。' : '缺少' + label + '。');
        return;
      }
      const { ref, fingerprint } = projectAttachment(project, asset.id, 0, src, asset.version);
      const r = rights.get(ref);
      if (!r || r.fingerprint !== fingerprint || r.state !== 'ok')
        row.problems.push(
          label +
            '授权' +
            (!r ? '未登记' : r.fingerprint !== fingerprint ? '需重审' : stateLabels[r.state]) +
            '。',
        );
      stamps.push([ref, fingerprint, asset.updated_at, asset.data, r?.revision]);
      return src;
    }
    const face = attachment(board, '分镜'),
      voice = attachment(track, '配音');
    const revision = createHash('sha256')
      .update(JSON.stringify([project, script?.id, s, start, cursor, stamps]))
      .digest('hex');
    targets.push({ ...row, face, audio: voice, revision });
  }
  return { shots, targets };
}
