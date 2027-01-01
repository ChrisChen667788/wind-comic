import { requireProjectAccess } from '@/lib/auth-guard';
import {
  protectProduct,
  readProductLock,
  ProductSourceChanged,
  InvalidProductImage,
} from '@/lib/repos/product-protection';
import { projectSeat } from '@/lib/project-share';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string; kitId: string }> };
const headers = { 'Cache-Control': 'private, no-store' };
const json = (value: unknown, status = 200) => Response.json(value, { status, headers });
const fail = () => json({ message: '商品图暂不可用，请刷新重试。' }, 503);
export async function GET(req: Request, { params }: Context) {
  const { id, kitId } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    const role = await projectSeat(id, access.userId);
    if (role !== 'owner' && role !== 'editor') return json({ message: '无编辑权限。' }, 403);
    return json({ record: await readProductLock(id, kitId), canApprove: role === 'owner' });
  } catch {
    return fail();
  }
}
export async function POST(req: Request, { params }: Context) {
  const { id, kitId } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    const body = await req.json().catch(() => null);
    if (body?.action === 'approve' && (await projectSeat(id, access.userId)) !== 'owner')
      return json({ message: '仅项目制片人可批准保护区。' }, 403);
    const out = await protectProduct(id, kitId, body, req.signal);
    if (out.saved) return json({ record: out.saved });
    const again = await requireProjectAccess(req, id, 'export');
    if (!again.ok) return json({ message: again.message }, again.status);
    return new Response(new Uint8Array(out.png), {
      headers: {
        ...headers,
        'Content-Type': 'image/png',
        'X-Content-Type-Options': 'nosniff',
        'X-Source-Digest': out.src.digest,
        'X-Image-Width': String(out.src.width),
        'X-Image-Height': String(out.src.height),
        'X-Verified-Pixels': String(out.verified ?? 0),
      },
    });
  } catch (e) {
    if (e instanceof ProductSourceChanged)
      return json({ message: '原件、授权、商品或保护区版本已变更。请重新预览并核对。' }, 409);
    if (e instanceof InvalidProductImage)
      return json(
        {
          message:
            '请检查保护区和背景色。原件需为本地的单张 8 位 sRGB PNG、JPEG 或 WebP，最多 1200 万像素和 24 MiB。',
        },
        400,
      );
    return fail();
  }
}
