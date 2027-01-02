import { requireProjectAccess } from '@/lib/auth-guard';
import { InventoryTooLarge } from '@/lib/project-inventory';
import { shotOrigins, setShotOrigin, OriginConflict } from '@/lib/repos/shot-origins';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
type Ctx = { params: Promise<{ id: string }> };
const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
function problem(e: unknown) {
  if (e instanceof OriginConflict) return json({ message: '素材、权限或分类已更改，请刷新后复核。' }, 409);
  if (e instanceof InventoryTooLarge) return json({ message: '待核对的素材过多，请分集整理后重试。' }, 413);
  return json({ message: '暂时无法核对镜头来源。' }, 503);
}
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = await requireProjectAccess(req, id, 'view');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    const result = await shotOrigins(
      id,
      access.userId,
      (await requireProjectAccess(req, id, 'edit')).ok,
      req.signal,
    );
    if (!(await requireProjectAccess(req, id, 'view')).ok) return json({ message: '权限已变更。' }, 403);
    return json(result);
  } catch (e) {
    return problem(e);
  }
}
export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    const saved = await setShotOrigin(id, access.userId, await req.json().catch(() => null), req.signal);
    return saved ? json(saved) : json({ message: '请选择有效素材与来源类别。' }, 400);
  } catch (e) {
    return problem(e);
  }
}
