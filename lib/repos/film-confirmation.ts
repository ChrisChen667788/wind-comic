import { createHash } from 'node:crypto';
import { getDbDriver } from '../db-driver';
import { decodedPicture } from '../decoded-picture';
import { finalAsset, finalSource } from '../series-cut-review';
import { computeTracks } from '../timeline-tracks';
import { pickScriptAsset, isPrimaryScript } from '../script-asset';
import { listAssetsByType } from './asset-repo';
import { projectSeat } from '../project-share';
import type { FilmConfirmation } from '../film-confirmation';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
type Approval = {
  status: string;
  reviewed_by_user_id: string | null;
  submitted_by_user_id: string | null;
  reviewed_at: string | null;
  updated_at: string;
  film_receipt: string | null;
};
type Selection = { film: string; subtitles: string; binding: string; count: number };
type Receipt = Selection & { reviewer: string; approvedAt: string; confirmedAt: string };
async function selection(id: string, signal: AbortSignal): Promise<Selection | null> {
  const videos = await listAssetsByType(id, 'final_video');
  const video = finalAsset(videos);
  const url = finalSource(videos);
  if (!video || !url) return null;
  const frame = await decodedPicture(url, 'first', signal, true);
  if (frame.state !== 'ready' || !frame.digest) return null;
  const scripts = (await listAssetsByType(id, 'script'))
    .filter((s) => isPrimaryScript(s.name))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id.localeCompare(a.id));
  const raw =
    pickScriptAsset(scripts).row?.data ??
    (
      await getDbDriver().get<{ script_data: string | null }>('SELECT script_data FROM projects WHERE id=?', [
        id,
      ])
    )?.script_data;
  const script = raw ? JSON.parse(raw) : null;
  if (!Array.isArray(script?.shots)) return null;
  const { subtitle } = await computeTracks(id, script);
  const cues = subtitle.map((c) => {
    if (!Number.isFinite(c.startSec) || !Number.isFinite(c.durationSec) || typeof c.label !== 'string')
      throw Error();
    return [c.label, c.startSec, c.durationSec, !!c.muted];
  });
  return {
    film: frame.digest,
    subtitles: hash([id, cues]),
    binding: hash([video.id, video.version]),
    count: cues.length,
  };
}
const reviewerCode = (id: string, user: string) => hash([id, user]).slice(0, 8);
export async function confirmFilm(
  id: string,
  actor: string,
  signal: AbortSignal,
  expected?: string,
): Promise<{ status: number; view: FilmConfirmation }> {
  const db = getDbDriver();
  const row = await db.get<Approval>(
    'SELECT status,reviewed_by_user_id,submitted_by_user_id,reviewed_at,updated_at,film_receipt FROM project_review_status WHERE project_id=?',
    [id],
  );
  const reviewer = row?.reviewed_by_user_id;
  const previous: Receipt | undefined = row?.film_receipt ? JSON.parse(row.film_receipt) : undefined;
  const base = {
    reviewer: reviewer
      ? (actor === reviewer ? '本人 · ' : '审批人 · ') + reviewerCode(id, reviewer)
      : '尚未审批',
    confirmedAt: previous?.confirmedAt ?? null,
    previous: previous ? { film: previous.film, subtitles: previous.subtitles } : undefined,
    canConfirm: false,
  };
  const fail = (message: string, status = expected === undefined ? 200 : 409) => ({
    status,
    view: { ...base, state: 'unavailable' as const, message },
  });
  if (
    !row ||
    row.status !== 'approved' ||
    !row.reviewed_at ||
    !reviewer ||
    !row.submitted_by_user_id ||
    row.submitted_by_user_id === reviewer
  )
    return fail('请先由另一位成员通过本轮审批。旧签收不再有效。');
  if (expected !== undefined && reviewer !== actor) return fail('仅本轮审批人可签收。', 403);
  const current = await selection(id, signal);
  if (!current) return fail('无法核对，不能视为已签收。请检查本机 MP4、解码环境与主稿字幕轨。');
  const seat = await projectSeat(id, actor);
  if (seat !== 'owner' && seat !== 'editor') return fail('项目权限已变更。', 403);
  const revision = hash([id, row.reviewed_at, reviewer, row.updated_at, row.film_receipt, current]);
  const same =
    previous &&
    previous.approvedAt === row.reviewed_at &&
    previous.reviewer === reviewer &&
    previous.binding === current.binding &&
    previous.film === current.film &&
    previous.subtitles === current.subtitles;
  const view: FilmConfirmation = {
    ...base,
    revision,
    film: current.film,
    subtitles: current.subtitles,
    count: current.count,
    state: same ? 'valid' : previous ? 'changed' : 'pending',
    canConfirm: actor === reviewer && !same,
    message: same
      ? '已签收，成片和字幕一致。'
      : previous
        ? '旧签收已失效。成片、字幕或审批轮次有变化，请重新核对。'
        : '已通过项目审批，尚未签收成片。',
  };
  if (expected === undefined) return { view, status: 200 };
  if (!view.canConfirm || expected !== revision) return fail('版本或签收记录已变化，请重新核对。');
  const receipt: Receipt = {
    ...current,
    reviewer,
    approvedAt: row.reviewed_at,
    confirmedAt: new Date().toISOString(),
  };
  const saved = await db.run(
    `UPDATE project_review_status SET film_receipt=?
 WHERE project_id=? AND status='approved' AND reviewed_by_user_id=? AND reviewed_at=? AND updated_at=?
 AND ${row.film_receipt === null ? 'film_receipt IS NULL' : 'film_receipt=?'}
 AND EXISTS (SELECT 1 FROM projects p WHERE p.id=? AND (p.user_id=? OR EXISTS (
 SELECT 1 FROM project_collaborators c WHERE c.project_id=p.id AND c.user_id=? AND c.role='editor')))`,
    [
      JSON.stringify(receipt),
      id,
      actor,
      row.reviewed_at,
      row.updated_at,
      ...(row.film_receipt === null ? [] : [row.film_receipt]),
      id,
      actor,
      actor,
    ],
  );
  if (saved.changes !== 1) return fail('签收记录或成员权限有变化，请重新核对。');
  // Re-read real media after the guarded write. A raced file swap cannot be shown as a successful confirmation.
  const check = await confirmFilm(id, actor, signal);
  return check.view.state === 'valid' && check.view.confirmedAt === receipt.confirmedAt
    ? check
    : fail('签收后复核发现变化，请重新核对。');
}
