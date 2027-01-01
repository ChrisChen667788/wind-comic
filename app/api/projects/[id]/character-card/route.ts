import { requireProjectAccess } from '@/lib/auth-guard';
import { cardOptions, publicCharacterCard, InvalidCard, StaleCard } from '@/lib/repos/character-card';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string }> };
const headers = { 'Cache-Control': 'private, no-store' };
const fail = (message: string, status: number) => Response.json({ message }, { status, headers });
export async function GET(req: Request, { params }: Context) {
  const { id } = await params;
  const g = await requireProjectAccess(req, id, 'view');
  if (!g.ok) return fail(g.message, g.status);
  try {
    const canExport = (await requireProjectAccess(req, id, 'export')).ok;
    return Response.json({ ...(await cardOptions(id)), canExport }, { headers });
  } catch {
    return fail('暂时无法核对角色授权。', 503);
  }
}
export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  const g = await requireProjectAccess(req, id, 'export');
  if (!g.ok) return fail(g.message, g.status);
  try {
    const result = await publicCharacterCard(id, await req.json().catch(() => null), req.signal);
    // Permission may be revoked while the server processes the selected images.
    const current = await requireProjectAccess(req, id, 'export');
    if (!current.ok) return fail('项目权限已变化，无法导出。', current.status);
    return new Response(new Uint8Array(result.bytes), {
      headers: {
        ...headers,
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="character-card.zip"',
        'X-Card-Images': String(result.images),
        'X-Card-Missing': String(result.missing),
      },
    });
  } catch (e) {
    if (e instanceof StaleCard) return fail('素材或授权已变化，请刷新后重新核对。', 409);
    if (e instanceof InvalidCard)
      return fail('请核对公开称呼、图片序号和颜色值，同一张图只能指定一次。', 400);
    return fail('导出失败，请刷新后重试。', 503);
  }
}
