import { getUserFromRequest } from '@/app/api/auth/lib';
import { buildSeasonDelivery, deliveryFailure } from '@/lib/season-delivery';
const active = new Set<string>();
const headers = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = getUserFromRequest(request)?.sub;
  if (!user) return fail('请先登录。', 401);
  if (active.has(user) || active.size >= 2) return fail('正在打包，请稍后再试。', 429);
  active.add(user);
  try {
    const { id } = await params;
    const archive = await buildSeasonDelivery(id, user, request.signal);
    if (!archive) return fail('未找到可交付的剧集。', 404);
    return new Response(new Uint8Array(archive.zip), {
      headers: {
        ...headers,
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="season.zip"',
        'X-Content-Type-Options': 'nosniff',
        'X-Season-Count': String(archive.count),
        'X-Season-Unverified': String(archive.unverified),
        'X-Season-Withheld': String(archive.withheld),
      },
    });
  } catch (e) {
    const message = deliveryFailure(e);
    return fail(message || '暂时无法打包，请稍后重试。', message ? 422 : 500);
  } finally {
    active.delete(user);
  }
}
