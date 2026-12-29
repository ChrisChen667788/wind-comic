import { requireProjectAccess } from '@/lib/auth-guard';
import { projectRights, setRights } from '@/lib/repos/asset-rights';
import { validUse } from '@/lib/asset-rights';
import { InventoryTooLarge } from '@/lib/project-inventory';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
const failure = (e: unknown) =>
  e instanceof InventoryTooLarge
    ? json({ message: '素材数量超过核对上限。' }, 413)
    : json({ message: '授权记录暂不可用，请稍后重试。' }, 503);
export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'view');
  if (!access.ok) return json({ message: access.message }, access.status);
  const purpose = new URL(req.url).searchParams.get('purpose') ?? 'public';
  if (!validUse(purpose)) return json({ message: '请选择导出用途。' }, 400);
  try {
    const editor = await requireProjectAccess(req, id, 'edit');
    return json(await projectRights(id, purpose, editor.ok));
  } catch (e) {
    return failure(e);
  }
}
export async function PATCH(req: Request, { params }: Ctx) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    const status = await setRights(id, await req.json().catch(() => null));
    if (status === 409) return json({ message: '素材或登记已更新，请刷新核对。' }, 409);
    if (status !== 200)
      return json({ message: '请核对来源、用途和日期。来源请用简短名称，勿填网址或密钥。' }, 400);
    return json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
