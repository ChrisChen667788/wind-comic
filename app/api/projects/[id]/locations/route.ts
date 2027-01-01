import { requireProjectAccess } from '@/lib/auth-guard';
import { readLocations, saveLocation, locationImage, LocationConflict } from '@/lib/repos/location-cards';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const headers = { 'Cache-Control': 'private, no-store' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
const failure = (err: unknown) =>
  err instanceof LocationConflict
    ? json({ message: '请核对同名地点、图片授权和版本。刷新后再保存。' }, 409)
    : json({ message: '暂时无法核对景点资料。' }, 503);
export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'view');
  if (!access.ok) return json({ message: access.message }, access.status);
  const q = new URL(req.url).searchParams;
  try {
    if (q.has('photo')) {
      const bytes = await locationImage(id, q.get('photo')!, Number(q.get('revision')));
      if (!(await requireProjectAccess(req, id, 'view')).ok) return json({ message: '权限已变更。' }, 403);
      return new Response(new Uint8Array(bytes), {
        headers: { ...headers, 'Content-Type': 'image/webp', 'X-Content-Type-Options': 'nosniff' },
      });
    }
    return json(await readLocations(id, (await requireProjectAccess(req, id, 'edit')).ok));
  } catch (e) {
    return failure(e);
  }
}
export async function PATCH(req: Request, { params }: Ctx) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return json({ message: access.message }, access.status);
  try {
    const result = await saveLocation(id, access.userId, await req.json().catch(() => null));
    return result
      ? json(result)
      : json({ message: '请核对名称、行政区域、读音、日期和图片。请勿填写网址、联系方式或密钥。' }, 400);
  } catch (e) {
    return failure(e);
  }
}
