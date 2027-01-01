import { createHash } from 'node:crypto';
import { requireProjectAccess } from '@/lib/auth-guard';
import { getDbDriver } from '@/lib/db-driver';
import { inspect, videos } from '@/lib/note-frame-reader';
import type { FrameNote, PinnedFrame } from '@/lib/frame-note';
import type { FrameReviewState, FrameReview } from '@/lib/frame-review';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
type ReviewRecord = {
  reason: string;
  assignee: string;
  candidate?: PinnedFrame;
  submittedBy?: string;
  approvedBy?: string;
  at: string;
};
type Row = {
  snapshot: string;
  review_data: string | null;
  review_state: FrameReviewState;
  review_revision: number;
};
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const fail = (message: string, status = 409) => reply({ message }, status);
const changed = () => fail('复审状态或待核对的画面已更新，请重新载入。');
const labelKey = (project: string, person: string) =>
  createHash('sha256')
    .update(JSON.stringify([project, person]))
    .digest('hex');
async function context(id: string, actor: string, note: string) {
  const db = getDbDriver();
  const row = await db.get<Row>(
    'SELECT snapshot,review_data,review_state,review_revision FROM project_frame_notes WHERE id=? AND project_id=?',
    [note, id],
  );
  if (!row) return null;
  const origin = JSON.parse(row.snapshot) as FrameNote;
  const saved = row.review_data ? (JSON.parse(row.review_data) as ReviewRecord) : undefined;
  const members = await db.query<{ id: string; name: string; owner: number }>(
    `
 SELECT u.id,u.name,CASE WHEN p.user_id=u.id THEN 1 ELSE 0 END AS owner
 FROM projects p JOIN users u ON u.id=p.user_id OR EXISTS (
 SELECT 1 FROM project_collaborators c WHERE c.user_id=u.id AND c.project_id=p.id AND c.role='editor')
 WHERE p.id=? ORDER BY u.name,u.id`,
    [id],
  );
  const seat = members.find((m) => m.id === actor),
    owner = seat?.owner === 1;
  const labels = members.map((m, i) => ({
    ...m,
    label: (m.owner ? '制片人' : '编辑') + ' · ' + (m.name?.trim() || '成员') + ' #' + (i + 1),
    value: labelKey(id, m.id),
  }));
  const state = row.review_state;
  const view: FrameReview = {
    state,
    revision: row.review_revision,
    reason: saved?.reason,
    candidate: saved?.candidate,
    assignee: saved
      ? (labels.find((m) => m.id === saved.assignee)?.label ?? '已离组，请重新指派')
      : undefined,
    choices: owner ? labels.map(({ value, label }) => ({ value, label })) : [],
    mayReturn: owner && state !== 'accepted' && !!origin.frame.binding,
    maySubmit: !!seat && saved?.assignee === actor && state === 'returned',
    mayApprove: !!seat && state === 'submitted' && actor !== saved?.submittedBy,
  };
  return { origin, saved, labels, view };
}
export async function GET(req: Request, ctx: Context) {
  const { id } = await ctx.params;
  const g = await requireProjectAccess(req, id, 'comment');
  if (!g.ok) return fail(g.message, g.status);
  const record = await context(id, g.userId, new URL(req.url).searchParams.get('note') ?? '');
  return record ? reply(record.view) : fail('找不到批注。', 404);
}
export async function PATCH(req: Request, ctx: Context) {
  const { id } = await ctx.params;
  const g = await requireProjectAccess(req, id, 'edit');
  if (!g.ok) return fail(g.message, g.status);
  const b = await req.json().catch(() => null);
  if (typeof b?.note !== 'string' || !Number.isSafeInteger(b.revision))
    return fail('请选择批注并刷新。', 400);
  const record = await context(id, g.userId, b.note);
  if (!record) return fail('找不到批注。', 404);
  const { origin, saved, labels, view } = record;
  if (view.revision !== b.revision) return changed();
  const at = new Date().toISOString(),
    original = origin.frame;
  let state: FrameReviewState, next: ReviewRecord;
  if (b.action === 'return') {
    if (!view.mayReturn) return fail('请由制片人退回有来源记录的批注。', 403);
    const target = labels.find((x) => x.value === b.assignee);
    if (!target || typeof b.reason !== 'string' || !b.reason.trim() || b.reason.length > 500)
      return fail('请选择当前处理人并填写退回原因。', 400);
    state = 'returned';
    next = { assignee: target.id, reason: b.reason.trim(), at };
  } else if (b.action === 'submit' || b.action === 'approve') {
    const approve = b.action === 'approve';
    if (!saved || !(approve ? view.mayApprove : view.maySubmit))
      return fail('须由指定成员提交，另一个制片人或编辑复审。', 403);
    const options = await videos(id, original.shot);
    const selected = options.find((v) => v.binding === original.binding);
    if (!selected || !original.binding) return fail('原镜头已移除或重排，请核对制作记录。');
    const fresh = await inspect(id, original.shot, selected.ref, { atSec: original.seconds }, req.signal);
    if (
      !fresh ||
      fresh.binding !== original.binding ||
      fresh.revision === original.revision ||
      fresh.image === original.image
    )
      return fail('原镜头的对应画面尚未变化。只改名或修改其他镜头不能提交。');
    if (approve) {
      if (saved.candidate?.revision !== fresh.revision || saved.candidate.image !== fresh.image)
        return changed();
      state = 'accepted';
      next = { ...saved, at, approvedBy: g.userId };
    } else {
      state = 'submitted';
      next = { ...saved, candidate: fresh, at, submittedBy: g.userId };
    }
  } else return fail('无效操作。', 400);
  const freshRole = await requireProjectAccess(req, id, 'edit');
  if (!freshRole.ok) return fail(freshRole.message, freshRole.status);
  const db = getDbDriver();
  const result = await db.transaction(async (tx) => {
    if (db.dialect === 'postgres')
      await tx.get('SELECT project_id FROM project_review_status WHERE project_id=? FOR UPDATE', [id]);
    if (state === 'returned') {
      const current = await tx.get<{ user_id: string }>(
        `SELECT p.user_id FROM projects p WHERE p.id=? AND
 (p.user_id=? OR EXISTS (SELECT 1 FROM project_collaborators c WHERE c.project_id=p.id AND c.user_id=? AND c.role='editor'))`,
        [id, next.assignee, next.assignee],
      );
      if (current?.user_id !== g.userId) return fail('成员已变化，请重新选择。');
      const review = await tx.get<{ status: string }>(
        'SELECT status FROM project_review_status WHERE project_id=?',
        [id],
      );
      if (review?.status === 'approved') return fail('项目已通过，请先退回草稿再指派。');
    }
    const r = await tx.run(
      'UPDATE project_frame_notes SET review_data=?,review_state=?,review_revision=review_revision+1 WHERE project_id=? AND id=? AND review_revision=? AND review_state=?',
      [JSON.stringify(next), state, id, b.note, b.revision, view.state],
    );
    return r.changes === 1 ? null : changed();
  });
  if (result) return result;
  const after = await context(id, g.userId, b.note);
  return after ? reply(after.view) : changed();
}
