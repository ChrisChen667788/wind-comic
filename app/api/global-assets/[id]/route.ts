/**
 * /api/global-assets/[id]
 *
 * GET    获取单个资产
 * PATCH  更新（name/description/tags/thumbnail/visualAnchors/metadata）
 * DELETE 删除
 *
 * 权限：asset.userId 必须等于当前 user；否则 403
 */

import { NextResponse } from 'next/server';
import { getUserFromRequest } from '../../auth/lib';
import {
  getGlobalAssetById,
  updateGlobalAsset,
  deleteGlobalAsset,
  type UpdateGlobalAssetInput,
} from '@/lib/repos/global-asset-repo'; // v9.0.3b: async, 双驱动

export const runtime = 'nodejs';

function resolveUserId(request: Request): string {
  const payload = getUserFromRequest(request);
  if (payload?.sub) return payload.sub;
  // v12.233(对抗复检收尾):删「无 token 回落 DB 第一个用户」——
  // 那等于匿名即以第一注册用户身份读写,且把行为记到真人头上。
  // 改哨兵:匿名请求查到的永远是空集,既不泄露也不误伤(与 v12.218 同款处理)。
  return '__no_auth__';
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const userId = resolveUserId(request);
    const { id } = await params;
    const asset = await getGlobalAssetById(id);
    if (!asset) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (asset.userId !== userId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    return NextResponse.json(asset);
  } catch (e) {
    console.error('[API] GET /global-assets/:id failed:', e);
    return NextResponse.json({ error: 'Failed to fetch asset' }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const userId = resolveUserId(request);
    const { id } = await params;
    const body = (await request.json().catch(() => ({}))) as UpdateGlobalAssetInput;
    const updated = await updateGlobalAsset(id, userId, body);
    if (!updated) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json(updated);
  } catch (e) {
    if (e instanceof Error && /Forbidden/.test(e.message)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    console.error('[API] PATCH /global-assets/:id failed:', e);
    return NextResponse.json({ error: 'Failed to update asset' }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const userId = resolveUserId(request);
    const { id } = await params;
    const ok = await deleteGlobalAsset(id, userId);
    if (!ok) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (e) {
    if (e instanceof Error && /Forbidden/.test(e.message)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    console.error('[API] DELETE /global-assets/:id failed:', e);
    return NextResponse.json({ error: 'Failed to delete asset' }, { status: 500 });
  }
}
