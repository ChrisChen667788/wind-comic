import { requireProjectAccess } from '@/lib/auth-guard';
import { LocationConflict } from '@/lib/repos/location-cards';
import { landmarkMenu, landmarkPair, saveLandmark } from '@/lib/repos/landmark-review';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
function failure(e: unknown) {
  return e instanceof LocationConflict
    ? json({ message: '参考、分镜或授权已变更，请刷新后重新比对。' }, 409)
    : json({ message: '暂时无法核对地标外观。' }, 503);
}
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = await requireProjectAccess(req, id, 'view');
  if (!access.ok) return json({ message: access.message }, access.status);
  const q = new URL(req.url).searchParams;
  try {
    const result = q.has('board')
      ? await landmarkPair(
          id,
          { board: q.get('board')!, revision: Number(q.get('revision')), location: q.get('location') ?? '' },
          req.signal,
        )
      : await landmarkMenu(id, (await requireProjectAccess(req, id, 'edit')).ok);
    if (!(await requireProjectAccess(req, id, 'view')).ok) return json({ message: '权限已变更。' }, 403);
    return json(result);
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    const note = await saveLandmark(id, access.userId, await req.json().catch(() => null), req.signal);
    return note
      ? json(note, 201)
      : json({ message: '请检查两处标注及偏差说明，请勿填写网址和联系方式。' }, 400);
  } catch (e) {
    return failure(e);
  }
}
