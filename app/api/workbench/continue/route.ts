import { requireUser, requireProjectAccess } from '@/lib/auth-guard';
import { recentPositions, rememberPosition } from '@/lib/repos/work-positions';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
export async function GET(req: Request) {
  const user = requireUser(req);
  if (!user.ok) return json({ message: user.message }, user.status);
  try {
    return json({ items: await recentPositions(user.userId) });
  } catch {
    return json({ message: '无法读取上次制作的位置。' }, 503);
  }
}
export async function PUT(req: Request) {
  const user = requireUser(req);
  if (!user.ok) return json({ message: user.message }, user.status);
  const body = await req.json().catch(() => null);
  if (
    typeof body?.project !== 'string' ||
    !body.project ||
    body.project.length > 128 ||
    !Number.isSafeInteger(body.shot) ||
    body.shot < 1 ||
    body.shot > 2147483647
  )
    return json({ message: '请指定主稿镜头。' }, 400);
  if (user.userId !== body.account) return json({ message: '账号已切换。' }, 403);
  const access = await requireProjectAccess(req, body.project, 'view');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    return (await rememberPosition(user.userId, body.project, body.shot))
      ? json({ saved: true })
      : json({ message: '镜头或权限已变化。' }, 409);
  } catch {
    return json({ message: '暂时无法记录位置。' }, 503);
  }
}
