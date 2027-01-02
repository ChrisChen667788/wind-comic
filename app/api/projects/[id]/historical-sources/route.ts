import { requireProjectAccess } from '@/lib/auth-guard';
import { CitationChanged, historicalIndex, updateCitation } from '@/lib/repos/historical-sources';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
type Ctx = { params: Promise<{ id: string }> };
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const failure = (e: unknown) =>
  e instanceof CitationChanged
    ? json({ message: '引用、镜头、景点或权限已变更，请刷新后重新核对。' }, 409)
    : json({ message: '暂时无法核对史料。' }, 503);
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = await requireProjectAccess(req, id, 'view');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    const result = await historicalIndex(
      id,
      access.userId,
      (await requireProjectAccess(req, id, 'edit')).ok,
      req.signal,
    );
    if (!(await requireProjectAccess(req, id, 'view')).ok) return json({ message: '权限已变更。' }, 403);
    return json(result);
  } catch (e) {
    return failure(e);
  }
}
export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    const body = await req.json().catch(() => null);
    if (body?.verified === true && !(await requireProjectAccess(req, id, 'handoff')).ok)
      return json({ message: '仅制片人可确认审校。' }, 403);
    const result = await updateCitation(id, access.userId, body, req.signal);
    return result
      ? json(result)
      : json({ message: '请填写年代、出处与页码或档号，不要填写网址或联系方式。' }, 400);
  } catch (e) {
    return failure(e);
  }
}
