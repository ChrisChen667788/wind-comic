import { requireProjectAccess } from '@/lib/auth-guard';
import { projectSeat } from '@/lib/project-share';
import { editFactSheet, readFactSheet } from '@/lib/repos/product-facts';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string; kitId: string }> };
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const fail = () => json({ message: '商品事实表暂时不可用。' }, 503);
const stale = () => json({ message: '资料、审批或凭据已变化，请刷新品牌资料。' }, 409);
export async function GET(req: Request, { params }: Context) {
  const { id, kitId } = await params;
  const access = await requireProjectAccess(req, id, 'view');
  if (!access.ok) return json({ message: access.message }, access.status);
  const revision = Number(new URL(req.url).searchParams.get('revision'));
  if (!Number.isSafeInteger(revision) || revision < 1 || !/^[a-f0-9]{64}$/.test(kitId))
    return json({ message: '请选择商品版本。' }, 400);
  try {
    const role = await projectSeat(id, access.userId);
    if (!role) return json({ message: '当前没有查看权限。' }, 403);
    const report = await readFactSheet(
      id,
      { id: kitId, revision },
      role === 'owner' || role === 'editor',
      role === 'owner',
    );
    return report ? json({ ...report, kitId, kitRevision: revision }) : stale();
  } catch {
    return fail();
  }
}
export async function PATCH(req: Request, { params }: Context) {
  const { id, kitId } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    const code = await editFactSheet(id, kitId, access.userId, await req.json().catch(() => null));
    if (code === 200) return json({ ok: true });
    if (code === 409) return stale();
    if (code === 403) return json({ message: '已批准的条目由制片人管理。' }, code);
    if (code === 413) return json({ message: '每个商品最多保存 100 条记录。' }, code);
    return json({ message: '请检查类型、内容、适用范围和来源，不要填链接或密钥。' }, code);
  } catch {
    return fail();
  }
}
