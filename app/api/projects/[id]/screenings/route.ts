import { requireUser } from '@/lib/auth-guard';
import { projectSeat } from '@/lib/project-share';
import {
  prepareScreening,
  publishScreening,
  revokeScreening,
  screeningInventory,
} from '@/lib/repos/screenings';
import { ScreeningError } from '@/lib/screening-clip';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store' };
const reply = (body: unknown, status = 200) => Response.json(body, { headers, status });
type Context = { params: Promise<{ id: string }> };
async function manage(
  request: Request,
  ctx: Context,
  auth: ReturnType<typeof requireUser>,
  op: 'list' | 'prepare' | 'publish' | 'revoke',
) {
  if (!auth.ok) return reply({ message: auth.message }, auth.status);
  const { id } = await ctx.params;
  if ((await projectSeat(id, auth.userId)) !== 'owner')
    return reply({ message: '仅制片人可管理审片邀请。' }, 403);
  try {
    if (op === 'list') return reply(await screeningInventory(id, auth.userId));
    const b = await request.json().catch(() => null);
    if (op === 'prepare')
      return reply(await prepareScreening(id, auth.userId, b?.refs, b?.expires, request.signal));
    if (typeof b?.id !== 'string') return reply({ message: '请重新选择邀请。' }, 400);
    if (op === 'publish') return reply(await publishScreening(id, auth.userId, b.id));
    await revokeScreening(id, auth.userId, b.id);
    return reply({ ok: true });
  } catch (e) {
    return e instanceof ScreeningError
      ? reply({ message: e.message }, 409)
      : reply({ message: '无法准备审片，请核对视频与本机转码配置。' }, 422);
  }
}
export async function GET(r: Request, c: Context) {
  return manage(r, c, requireUser(r), 'list');
}
export async function POST(r: Request, c: Context) {
  return manage(r, c, requireUser(r), 'prepare');
}
export async function PATCH(r: Request, c: Context) {
  return manage(r, c, requireUser(r), 'publish');
}
export async function DELETE(r: Request, c: Context) {
  return manage(r, c, requireUser(r), 'revoke');
}
