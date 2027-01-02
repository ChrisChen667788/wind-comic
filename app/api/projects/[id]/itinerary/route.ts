import { requireProjectAccess } from '@/lib/auth-guard';
import { ItineraryConflict, readItinerary, saveItinerary } from '@/lib/repos/itinerary';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
type Ctx = { params: Promise<{ id: string }> };
const json = (v: unknown, status = 200) =>
  Response.json(v, { status, headers: { 'Cache-Control': 'private, no-store' } });
function failure(e: unknown) {
  return e instanceof ItineraryConflict
    ? json({ message: '行程、景点资料或分镜已变更，请刷新后复核。' }, 409)
    : json({ message: '暂时无法核对行程。' }, 503);
}
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = await requireProjectAccess(req, id, 'view');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    return json(await readItinerary(id, (await requireProjectAccess(req, id, 'edit')).ok));
  } catch (e) {
    return failure(e);
  }
}
export async function PUT(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    const saved = await saveItinerary(id, access.userId, await req.json().catch(() => null));
    return saved ? json(saved) : json({ message: '请检查行程站点、镜头分配与资料版本。' }, 400);
  } catch (e) {
    return failure(e);
  }
}
