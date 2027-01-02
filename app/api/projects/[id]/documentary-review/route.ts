import { requireProjectAccess } from '@/lib/auth-guard';
import { documentaryBoard, decideReview, NotReviewer, ReviewConflict } from '@/lib/repos/documentary-review';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
function problem(e: unknown) {
  if (e instanceof NotReviewer) return json({ message: '请由制片人分配，指定的审核人本人提交意见。' }, 403);
  if (e instanceof ReviewConflict)
    return json({ message: '材料、成员或审核版本已变化，请刷新后核对。' }, 409);
  return json({ message: '暂时无法读取审核项。' }, 503);
}
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const auth = await requireProjectAccess(req, id, 'comment');
  if (!auth.ok) return json({ message: auth.message }, auth.status);
  try {
    const data = await documentaryBoard(id, auth.userId, req.signal);
    if (!(await requireProjectAccess(req, id, 'comment')).ok) return json({ message: '权限已变化。' }, 403);
    return json(data);
  } catch (e) {
    return problem(e);
  }
}
export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const auth = await requireProjectAccess(req, id, 'comment');
  if (!auth.ok) return json({ message: auth.message }, auth.status);
  try {
    const value = await req.json().catch(() => null);
    const result = await decideReview(id, auth.userId, value, req.signal);
    return result ? json(result) : json({ message: '请检查审核项和退回原因。请勿填写联系方式或链接。' }, 400);
  } catch (e) {
    return problem(e);
  }
}
