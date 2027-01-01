import { requireProjectAccess } from '@/lib/auth-guard';
import { readBrands, saveBrand } from '@/lib/repos/brand-kits';
import { InventoryTooLarge } from '@/lib/project-inventory';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string }> };
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const failure = (err: unknown) =>
  err instanceof InventoryTooLarge
    ? json({ message: '素材数量超过核对上限。' }, 413)
    : json({ message: '暂时不能核对品牌资料，请重试。' }, 503);
export async function GET(req: Request, { params }: Context) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'view');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    return json(await readBrands(id, (await requireProjectAccess(req, id, 'edit')).ok));
  } catch (e) {
    return failure(e);
  }
}
export async function PATCH(req: Request, { params }: Context) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    const value = await saveBrand(id, await req.json().catch(() => null));
    if (value === null)
      return json({ message: '请检查名称、六位色号、商标与字体授权凭据。请勿填写网址或密钥。' }, 400);
    if (!value) return json({ message: '同名记录已存在，或版本、原件、授权有变化。请刷新核对。' }, 409);
    return json(value);
  } catch (e) {
    return failure(e);
  }
}
