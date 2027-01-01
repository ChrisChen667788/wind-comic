import { requireProjectAccess } from '@/lib/auth-guard';
import { confirmFilm } from '@/lib/repos/film-confirmation';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
const send = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
async function handle(req: Request, ctx: Context, write = false) {
  const { id } = await ctx.params;
  const user = await requireProjectAccess(req, id, 'edit');
  if (!user.ok) return send({ message: user.message }, user.status);
  const revision = write ? (await req.json().catch(() => null))?.revision : undefined;
  if (write && (typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision)))
    return send({ message: '请先核对当前版本。' }, 400);
  try {
    const result = await confirmFilm(id, user.userId, req.signal, revision);
    if (result.status !== 200) return send({ message: result.view.message }, result.status);
    return send(result.view);
  } catch {
    return send({ message: '未能核对签收信息，请重新读取。' }, 422);
  }
}
export const GET = (req: Request, ctx: Context) => handle(req, ctx);
export const POST = (req: Request, ctx: Context) => handle(req, ctx, true);
