import { requireProjectAccess } from '@/lib/auth-guard';
import { projectSeat } from '@/lib/project-share';
import { getDbDriver } from '@/lib/db-driver';
import { changeTrack, reviewTracks } from '@/lib/repos/review-track-repo';
export const runtime = 'nodejs';
const reply = (v: unknown, status = 200) =>
  Response.json(v, { status, headers: { 'Cache-Control': 'private, no-store' } });
type Context = { params: Promise<{ id: string }> };
async function show(id: string, user: string) {
  const role = await projectSeat(id, user);
  if (role !== 'owner' && role !== 'editor') return reply({ message: '需编辑权限。' }, 403);
  const data = await reviewTracks(getDbDriver(), id, user, role === 'owner');
  return data ? reply(data) : reply({ message: '本轮审片已结束，请刷新。' }, 409);
}
export async function GET(req: Request, c: Context) {
  const { id } = await c.params;
  const g = await requireProjectAccess(req, id, 'edit');
  return g.ok ? show(id, g.userId) : reply({ message: g.message }, g.status);
}
export async function PATCH(req: Request, c: Context) {
  const { id } = await c.params;
  const g = await requireProjectAccess(req, id, 'edit');
  if (!g.ok) return reply({ message: g.message }, g.status);
  const b = await req.json().catch(() => null);
  if (b?.action === 'enable' && (await projectSeat(id, g.userId)) !== 'owner')
    return reply({ message: '仅制片人可启用。' }, 403);
  const result = await changeTrack(id, g.userId, b);
  if (result !== 200)
    return reply(
      {
        message:
          result === 409
            ? '当前轮次或本项意见已更新，请刷新核对。'
            : result === 403
              ? '提交人不能自审。'
              : '请检查审片项目和修改意见。',
      },
      result,
    );
  return show(id, g.userId);
}
