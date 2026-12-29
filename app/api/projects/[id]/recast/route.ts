import { requireProjectAccess } from '@/lib/auth-guard';
import { recast, recastPreview } from '@/lib/repos/recast';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const json = (v: unknown, status = 200) =>
  Response.json(v, { status, headers: { 'Cache-Control': 'private, no-store' } });
export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  const g = await requireProjectAccess(req, id, 'view');
  if (!g.ok) return json({ message: g.message }, g.status);
  try {
    const preview = await recastPreview(id);
    return preview ? json(preview) : json({ message: '请先核对主稿和镜头编号。' }, 409);
  } catch {
    return json({ message: '无法读取选角信息。' }, 503);
  }
}
export async function PATCH(req: Request, { params }: Ctx) {
  const { id } = await params;
  const g = await requireProjectAccess(req, id, 'edit');
  if (!g.ok) return json({ message: g.message }, g.status);
  try {
    const result = await recast(id, await req.json().catch(() => null));
    if (result === 409) return json({ message: '剧本或定妆图已更新，请刷新再选。' }, 409);
    if (result !== 200)
      return json({ message: '请核对角色、参考图和镜头范围，同一镜头不可重复使用同一演员。' }, 400);
    return json({ ok: true });
  } catch {
    return json({ message: '换角未保存，请重试。' }, 503);
  }
}
