import { workerStillOwns } from '../worker-lease';
import { requireOpenVideo, estimateOpenVideo, withVideoControl } from './video-control-repo';
import { SubmissionPaused } from '../video-submission';
import { videoCostEvidence, readVideoCost } from '../video-cost-evidence';
import { createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { getDbDriver } from '../db-driver';
import {
  canReviewSubmission,
  lostVideoResponse,
  SubmissionPending,
  type SubmissionRecord,
  type SubmissionScope,
} from '../video-submission';
import { videoProviderFamily } from '../video-migration';
import { publicVideoLabels } from '../shot-video-capabilities';
import { isHardBudget } from '../production-limit';
import type { VideoGenerateResult } from '../video-providers/types';

const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const now = () => new Date().toISOString();
const columns = 'id,shot_number,provider,status,submitted_at,accepted_at,receipt_digest,updated_at';
export async function assertNoPendingVideo(scope: SubmissionScope) {
  try {
    const active = await getDbDriver().get(
      `SELECT id FROM project_video_submissions WHERE project_id=? AND shot_number=?
       AND (status IN ('sending','accepted','uncertain') OR (run_digest=? AND status IN ('finished','reviewed'))) LIMIT 1`,
      [scope.projectId, scope.shot, digest(scope.run)],
    );
    if (active) throw new SubmissionPending();
  } catch {
    throw new SubmissionPending();
  }
}

export async function videoReceipts(project: string) {
  const rows = await getDbDriver().query<SubmissionRecord & { cost_evidence: string | null }>(
    `SELECT ${columns},cost_evidence FROM project_video_submissions WHERE project_id=?
     ORDER BY CASE WHEN status IN ('sending','accepted','uncertain') THEN 0 ELSE 1 END,submitted_at DESC,id LIMIT 200`,
    [project],
  );
  return rows.map(({ cost_evidence, ...row }) => ({ ...row, cost: readVideoCost(cost_evidence) }));
}
export async function markVideoReviewed(project: string, id: string, revision: string) {
  const db = getDbDriver();
  const row = await db.get<SubmissionRecord>(
    `SELECT ${columns} FROM project_video_submissions WHERE project_id=? AND id=?`,
    [project, id],
  );
  if (!row || row.updated_at !== revision || !canReviewSubmission(row)) return false;
  const res = await db.run(
    "UPDATE project_video_submissions SET status='reviewed',updated_at=? WHERE project_id=? AND id=? AND status=? AND updated_at=?",
    [now(), project, id, row.status, revision],
  );
  return res.changes === 1;
}
type Ticket = { project: string; id: string; sent: boolean; accepted: boolean; rejected: boolean; acceptedDigest?: string };
const context = new AsyncLocalStorage<Ticket>();
// A custom plugin never receives a project, account, database handle or idempotency key.
export async function checkVideoRequest() {
  const ticket = context.getStore();
  if (ticket) {
    if (!(await workerStillOwns(getDbDriver()))) throw new SubmissionPending();
    await requireOpenVideo(ticket.project);
  }
}
export function beganVideoRequest() {
  const ticket = context.getStore();
  if (ticket) {
    ticket.sent = true;
    ticket.rejected = false;
  }
}
export function rejectedVideoRequest() {
  const ticket = context.getStore();
  if (ticket) ticket.rejected = true;
}
// The inline reference retry is safe only when the create request was refused.
// A poll error must never trigger another POST inside the same submission.
export function canRetryRejectedVideo() {
  const t = context.getStore();
  return !t || (t.rejected && !t.accepted);
}
export async function acceptedVideoRequest(taskId: string) {
  const ticket = context.getStore();
  if (!ticket) return;
  ticket.accepted = true;
  ticket.acceptedDigest = digest(taskId);
  const at = now();
  const result = await getDbDriver().run(
    "UPDATE project_video_submissions SET status='accepted',accepted_at=?,receipt_digest=?,updated_at=? WHERE id=? AND status='sending'",
    [at, ticket.acceptedDigest, at, ticket.id],
  );
  if (result.changes !== 1) throw new SubmissionPending();
}
async function settle(ticket: Ticket, status: SubmissionRecord['status'], submission?: VideoGenerateResult) {
  const returned =
    typeof submission?.upstreamId === 'string' && submission.upstreamId.trim()
      ? digest(submission.upstreamId)
      : null;
  const evidence = videoCostEvidence(
    ticket.acceptedDigest && ticket.acceptedDigest !== returned ? undefined : submission,
  );
  const result = await getDbDriver().run(
    `UPDATE project_video_submissions SET status=?,updated_at=?,receipt_digest=COALESCE(receipt_digest,?),cost_evidence=?,result_digest=?
    WHERE id=? AND status IN ('sending','accepted')`,
    [status, now(), returned, JSON.stringify(evidence), status === 'finished' && submission?.videoUrl ? digest(submission.videoUrl) : null, ticket.id],
  );
  if (result.changes !== 1) throw new SubmissionPending();
}
export async function submitVideoOnce(
  scope: SubmissionScope,
  provider: string,
  attempt: number | 'legacy' | 'retry-a' | 'retry-b',
  generate: () => Promise<VideoGenerateResult>,
) {
  const id = digest(JSON.stringify([scope.projectId, scope.run, scope.shot, provider, attempt]));
  const labelId = typeof attempt === 'number' ? provider : videoProviderFamily(provider);
  const at = now();
  const ticket: Ticket = { project: scope.projectId, id, sent: false, accepted: false, rejected: false };
  try {
    await withVideoControl(scope.projectId, async (tx) => {
      if (!(await workerStillOwns(tx))) throw new SubmissionPending();
      await requireOpenVideo(scope.projectId,tx);
      await tx.run(
        `INSERT INTO project_video_submissions(id,run_digest,project_id,shot_number,provider,status,submitted_at,updated_at,estimate_cny)
        VALUES(?,?,?,?,?,'sending',?,?,?)`,
        [id, digest(scope.run), scope.projectId, scope.shot, publicVideoLabels([{ id: labelId }])[0], at, at,
          estimateOpenVideo(provider,scope.seconds)],
      );
    });
  } catch (error) {
    if (error instanceof SubmissionPaused) throw error;
    // Includes both duplicate operation IDs and another run with an unresolved send.
    throw new SubmissionPending();
  }
  let result: VideoGenerateResult;
  try {
    result = await context.run(ticket, generate);
  } catch (error) {
    const uncertain =
      !ticket.rejected &&
      (ticket.sent || ticket.accepted || (!isHardBudget(error) && lostVideoResponse(error)));
    await settle(ticket, uncertain ? 'uncertain' : 'rejected').catch(() => {
      throw new SubmissionPending();
    });
    if (uncertain) throw new SubmissionPending();
    throw error;
  }
  // Plugins only support remote and inline video. A private local URL must not
  // be marked finished here and then rejected by the registry, triggering a second order.
  const complete =
    typeof result?.videoUrl === 'string' &&
    (/^https?:\/\//.test(result.videoUrl) ||
      result.videoUrl.startsWith('data:video/') ||
      (typeof attempt !== 'number' && /^\/api\/serve-file(?:\?|$)/.test(result.videoUrl)));
  await settle(ticket, complete ? 'finished' : 'uncertain', result).catch(() => {
    throw new SubmissionPending();
  });
  if (!complete) throw new SubmissionPending();
  return result;
}
