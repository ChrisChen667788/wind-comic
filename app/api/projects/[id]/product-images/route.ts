import { requireProjectAccess } from '@/lib/auth-guard';
import { readHandoffBody } from '@/lib/handoff-request';
import { storeLocalPng } from '@/lib/storage';
import { createAsset } from '@/lib/repos/asset-repo';
import { cleanProductPng } from '@/lib/repos/product-protection';
import { imageRoles } from '@/lib/product-protection';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const reply = (message: string, status: number) =>
  Response.json({ message }, { status, headers: { 'Cache-Control': 'private, no-store' } });
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return reply(access.message, access.status);
  const role = new URL(req.url).searchParams.get('role');
  if (!role || !Object.hasOwn(imageRoles, role)) return reply('请选择图片用途。', 400);
  if (!/^image\/(png|jpeg|webp)$/i.test(req.headers.get('content-type') || ''))
    return reply('请选择 PNG、JPEG 或 WebP 图片。', 415);
  const max = 24 * 1024 * 1024;
  let bytes: Buffer;
  try {
    bytes = await readHandoffBody(req, max);
  } catch {
    return reply('读取失败。单张图片最大 24 MiB。', 413);
  }
  let png: Buffer;
  try {
    png = await cleanProductPng(bytes);
  } catch {
    return reply('需要单张 8 位 sRGB 图片，最多 1200 万像素。', 400);
  }
  if (png.length > max) return reply('无损转存后超过 24 MiB，请先缩小原图。', 413);
  try {
    const confirmed = await requireProjectAccess(req, id, 'edit');
    if (!confirmed.ok) return reply(confirmed.message, confirmed.status);
    const put = await storeLocalPng(png);
    const name = imageRoles[role as keyof typeof imageRoles] + ' · ' + put.key.slice(0, 8);
    await createAsset({
      projectId: id,
      type: 'prop',
      name,
      data: { productImage: role },
      mediaUrls: [put.url],
    });
    return reply(name + ' 已存入项目。请在「核对素材授权」中登记来源和用途。', 201);
  } catch {
    return reply('保存未确认，请刷新项目核对。', 503);
  }
}
