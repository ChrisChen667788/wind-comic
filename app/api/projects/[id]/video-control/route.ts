import { requireProjectAccess } from '@/lib/auth-guard';
import { getOwnedProject } from '@/lib/repos/project-repo';
import { parseOrderPage, videoControl, setVideoPause, noteVideoCancellation } from '@/lib/repos/video-control-repo';

type Context = { params: Promise<{ id: string }> };
function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
async function handle(req: Request, ctx: Context, write: boolean) {
  const { id } = await ctx.params;
  const g = await requireProjectAccess(req, id, write ? 'edit' : 'view');
  if (!g.ok) return reply({}, g.status);
  if (!(await getOwnedProject(id, g.userId))) return reply({}, 403);
  if (!write) {
    const page = parseOrderPage(new URL(req.url).searchParams);
    if (page === null) return reply({}, 400);
    return reply(await videoControl(id, page));
  }
  const v = await req.json().catch(() => null);
  let ok = false;
  if (typeof v?.paused === 'boolean' && Number.isSafeInteger(v.revision) && v.revision >= 0) {
    ok = await setVideoPause(id, g.userId, v.paused, v.revision);
  } else if (
    v?.checked === true &&
    (v?.note === 'requested' || v.note === 'confirmed') &&
    typeof v.id === 'string' &&
    /^[a-f0-9]{64}$/.test(v.id) &&
    typeof v.updated === 'string' &&
    v.updated.length <= 64
  ) {
    ok = await noteVideoCancellation(id, g.userId, v.id, v.updated, v.note === 'confirmed');
  } else return reply({}, 400);
  return reply({ ok }, ok ? 200 : 409);
}
export const GET = (req: Request, ctx: Context) => handle(req, ctx, false);
export const PATCH = (req: Request, ctx: Context) => handle(req, ctx, true);
