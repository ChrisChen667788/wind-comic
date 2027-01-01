export const proofMessage = '视频任务可能已受理，已停止自动提交。请到项目监看台核对回执和服务商任务记录。';
export class SubmissionPending extends Error {
  readonly code = 'VIDEO_SUBMISSION_PENDING';
  constructor(readonly completed: import('@/types/agents').VideoClip[] = []) {
    super(proofMessage);
  }
}
// Also stops every fallback path that already protects an unresolved receipt.
export class SubmissionPaused extends SubmissionPending {
  constructor(completed: import('@/types/agents').VideoClip[] = []) {
    super(completed);
    this.message = '已暂停新视频提交。在途订单仍可能计费，请到项目监看台查看。';
  }
}
export type SubmissionScope = {
  seconds?: number;
  projectId: string;
  run: string;
  shot: number;
  migration?: import('./video-migration').VideoMigration | null;
};
export type SubmissionRecord = {
  id: string;
  shot_number: number;
  provider: string;
  status: 'sending' | 'accepted' | 'uncertain' | 'rejected' | 'finished' | 'reviewed';
  submitted_at: string;
  accepted_at: string | null;
  receipt_digest: string | null;
  updated_at: string;
};
export function canReviewSubmission(row: SubmissionRecord, now = Date.now()) {
  // A crashed worker may never report a timeout. Protect an active polling window.
  return (
    row.status === 'uncertain' ||
    (['sending', 'accepted'].includes(row.status) && now - Date.parse(row.updated_at) > 30 * 60_000)
  );
}

// A plugin may throw a Fetch error, an HTTP client error or a plain response object.
// Check a single cause as well, without serializing private request/response data.
export function lostVideoResponse(error: unknown) {
  const details = (value: unknown) =>
    value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  for (const value of [error, details(error).cause]) {
    const row = details(value);
    const statuses = [row.status, row.statusCode, details(row.response).status];
    if (statuses.some((s) =>
      (typeof s === 'number' || typeof s === 'string') && /^(?:408|409|5\d\d)$/.test(String(s))
    )) return true;
    const fields = [value, row.name, row.code, row.message];
    if (fields.some((s) =>
      typeof s === 'string' &&
      /network|connection|offline|socket|ECONN|fetch failed|failed to fetch|ETIMEDOUT|timed? ?out|abort|unexpected end of JSON|连接中断|超时|断网|\b(?:408|409|5\d\d)\b/i.test(s)
    )) return true;
  }
  return false;
}
