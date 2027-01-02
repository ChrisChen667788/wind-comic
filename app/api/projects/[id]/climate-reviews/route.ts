import { requireProjectAccess } from '@/lib/auth-guard';
import { CutChanged, climateHistory, reviewClimate } from '@/lib/repos/climate-review';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
type Ctx = { params: Promise<{ id: string }> };
const json = (v: unknown, status = 200) =>
  Response.json(v, { status, headers: { 'Cache-Control': 'private, no-store' } });
function failure(e: unknown) {
  return e instanceof CutChanged
    ? json({ message: '分镜、镜序或复核意见已变更，请刷新后复核。' }, 409)
    : json({ message: '暂时无法读取衔接复核记录。' }, 503);
}
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = await requireProjectAccess(req, id, 'view');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    return json(await climateHistory(id, (await requireProjectAccess(req, id, 'edit')).ok, req.signal));
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    const saved = await reviewClimate(id, access.userId, await req.json().catch(() => null), req.signal);
    return saved ? json(saved) : json({ message: '请核对两镜的观察项并填写复核理由。' }, 400);
  } catch (e) {
    return failure(e);
  }
}
