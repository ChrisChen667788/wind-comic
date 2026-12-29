import { requireProjectAccess } from '@/lib/auth-guard';
import { reviewFrames, reviewSource, saveCastReview } from '@/lib/repos/cast-review';
import { localImagePath } from '@/lib/engine-refs';
import { sniffImageMime } from '@/lib/first-frame';
import { stat } from 'node:fs/promises';
import sharp from 'sharp';

type Context = { params: Promise<{ id: string }> };
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const error = (message: string, status: number) => Response.json({ message }, { status, headers });
export async function GET(req: Request, { params }: Context) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'view');
  if (!access.ok) return error(access.message, access.status);
  const query = new URL(req.url).searchParams;
  const asset = query.get('frame');
  if (!asset) return Response.json({ frames: await reviewFrames(id) }, { headers });
  const url = await reviewSource(id, asset, query.get('revision') || '');
  if (!url) return error('画面已变更，请刷新。', 409);
  try {
    const file = localImagePath(url);
    if (file && sniffImageMime(file) && (await stat(file)).size <= 32 * 1024 * 1024) {
      const image = await sharp(file, { limitInputPixels: 40000000 })
        .rotate()
        .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 88 })
        .toBuffer();
      return new Response(new Uint8Array(image), { headers: { ...headers, 'Content-Type': 'image/jpeg' } });
    }
  } catch {
    /* keep missing and unreadable files private */
  }
  return error('请先将分镜图保存到本机。', 404);
}
export async function PATCH(req: Request, { params }: Context) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return error(access.message, access.status);
  const status = await saveCastReview(id, await req.json().catch(() => null));
  if (status === 409) return error('分镜或复核记录已更新，请刷新后重试。', status);
  if (status !== 200) return error('请选择本镜人物和偏差类型。', status);
  return Response.json({ ok: true }, { headers });
}
