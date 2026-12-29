import { getUserFromRequest } from '@/app/api/auth/lib';
import { decidePilot } from '@/lib/repos/series-pilot';
const reply = (value: object, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = getUserFromRequest(req)?.sub;
  if (!user) return reply({ error: '请先登录。' }, 401);
  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (
    !body ||
    typeof body.attempt !== 'string' ||
    typeof body.cut !== 'string' ||
    !['approve', 'reject'].includes(body.decision)
  )
    return reply({ error: '请核对试制集和审核操作。' }, 400);
  const code = await decidePilot(id, user, body.attempt, body.cut, body.decision === 'approve');
  return code === 200
    ? reply({ ok: true })
    : reply({ error: code === 404 ? '找不到此系列。' : '样片或审核状态已变化，请刷新重看。' }, code);
}
