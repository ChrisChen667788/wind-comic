import { requireProjectAccess } from '@/lib/auth-guard';
import { projectSeat } from '@/lib/project-share';
import { readHandoffBody } from '@/lib/handoff-request';
import { readViews, operateView, PhotoForbidden, MissingPhoto } from '@/lib/repos/product-views';
import { InvalidProductImage, ProductSourceChanged } from '@/lib/repos/product-protection';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string; kitId: string }> };
const headers = { 'Cache-Control': 'private, no-store' };
const json = (value: unknown, status = 200) => Response.json(value, { status, headers });
function failure(e: unknown) {
  if (e instanceof PhotoForbidden) return json({ message: '仅制片人可核对或撤下实拍图。' }, 403);
  if (e instanceof MissingPhoto) return json({ message: '此角度还没有批准的实拍图，请先补图。' }, 409);
  if (e instanceof ProductSourceChanged)
    return json({ message: '商品、图片、授权或分镜有变化，请刷新后重新核对。' }, 409);
  if (e instanceof InvalidProductImage)
    return json({ message: '请核对图片与角度。同一张图不能标为多个角度。' }, 400);
  return json({ message: '暂时无法确认实拍资料，请刷新核对。' }, 503);
}
export async function GET(req: Request, { params }: Context) {
  const { id, kitId } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    return json(await readViews(id, kitId, (await projectSeat(id, access.userId)) === 'owner', req.signal));
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: Request, { params }: Context) {
  const { id, kitId } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return json({ message: access.message }, access.status);
  let body: unknown;
  try {
    body = JSON.parse((await readHandoffBody(req, 8192)).toString('utf8'));
  } catch {
    return json({ message: '请选择有效的图片、角度和分镜。' }, 400);
  }
  try {
    const seat = await projectSeat(id, access.userId);
    if (seat !== 'owner' && seat !== 'editor') throw new PhotoForbidden();
    const out = await operateView(id, kitId, body, seat === 'owner', req.signal);
    if ('revision' in out) return json(out);
    const again = await requireProjectAccess(req, id, 'export');
    if (!again.ok) return json({ message: again.message }, again.status);
    return new Response(new Uint8Array(out.png), {
      headers: {
        ...headers,
        'Content-Type': 'image/png',
        'X-Content-Type-Options': 'nosniff',
        'X-Source-Digest': out.digest,
      },
    });
  } catch (e) {
    return failure(e);
  }
}
