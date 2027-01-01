import { requireProjectAccess } from '@/lib/auth-guard';
import { getOwnedProject } from '@/lib/repos/project-repo';
import { markVideoReviewed, videoReceipts } from '@/lib/repos/video-submission-repo';
import { canReviewSubmission } from '@/lib/video-submission';

type Context = { params: Promise<{ id: string }> };
const denial = (status: number) => Response.json({ message: '请核对登录和项目权限。' }, { status });
export async function GET(req: Request, ctx: Context) {
  const { id } = await ctx.params;
  const g = await requireProjectAccess(req, id, 'view');
  if (!g.ok) return denial(g.status);
  const owner = !!(await getOwnedProject(id, g.userId));
  const receipts = (await videoReceipts(id)).map((row) => ({
    ...row,
    reviewable: owner && canReviewSubmission(row),
  }));
  return Response.json({ receipts }, { headers: { 'Cache-Control': 'private, no-store' } });
}
export async function PATCH(req: Request, ctx: Context) {
  const { id } = await ctx.params;
  const g = await requireProjectAccess(req, id, 'edit');
  if (!g.ok) return denial(g.status);
  if (!(await getOwnedProject(id, g.userId))) return denial(403);
  const body = await req.json().catch(() => null);
  if (
    body?.verified !== true ||
    typeof body.id !== 'string' ||
    !/^[a-f0-9]{64}$/.test(body.id) ||
    typeof body.revision !== 'string'
  )
    return Response.json({ message: '请先核对服务商的任务和账单。' }, { status: 400 });
  if (!(await markVideoReviewed(id, body.id, body.revision)))
    return Response.json({ message: '回执状态已变化，或任务仍在处理中。请刷新。' }, { status: 409 });
  return Response.json({ ok: true });
}
