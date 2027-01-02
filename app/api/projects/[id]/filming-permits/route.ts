import { requireProjectAccess } from '@/lib/auth-guard';
import { validUse } from '@/lib/asset-rights';
import { filmingPermits, PermitChanged, setPermit } from '@/lib/repos/filming-permits';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
const failure = (e: unknown) =>
  e instanceof PermitChanged
    ? json({ message: '素材、授权或许可已改变，请刷新并核对。' }, 409)
    : json({ message: '拍摄许可暂时不可用。' }, 503);
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = await requireProjectAccess(req, id, 'view');
  if (!access.ok) return json({ message: access.message }, access.status);
  const purpose = new URL(req.url).searchParams.get('purpose') ?? 'public';
  if (!validUse(purpose)) return json({ message: '请选择发布范围。' }, 400);
  try {
    return json(await filmingPermits(id, purpose, (await requireProjectAccess(req, id, 'handoff')).ok));
  } catch (e) {
    return failure(e);
  }
}
export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = await requireProjectAccess(req, id, 'handoff');
  if (!access.ok) return json({ message: '仅制片人可以登记拍摄许可。' }, access.status);
  try {
    const updated = await setPermit(id, access.userId, await req.json().catch(() => null));
    return updated ? json(updated) : json({ message: '请填写有效许可状态、档案编号和有效期。' }, 400);
  } catch (e) {
    return failure(e);
  }
}
