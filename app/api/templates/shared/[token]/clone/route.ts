/**
 * POST /api/templates/shared/[token]/clone · v2.18 P2.3
 *
 * 把分享链接背后的模板克隆到当前用户的个人模板库 (global_assets type='template').
 * 要求 auth (匿名用户拿到的 demo-user id 也算).
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireUser, requireProjectAccess } from '@/lib/auth-guard';
import { getUserFromRequest } from '../../../../auth/lib';
import { createGlobalAsset } from '@/lib/repos/global-asset-repo'; // v9.0.3b: async, 双驱动
import {
  readSharedStructure,
  incrementCloneCount,
} from '@/lib/template-share';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  // v12.234(二轮对抗复检):文件头注释写着「要求 auth」,但 resolveUserId 匿名回落 '__no_auth__'
  // 且后面没有任何 401 —— 注释承诺的守卫根本不存在,匿名即可克隆出一条 '__no_auth__' 属主的资产。
  const _g = await requireUser(request);
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });
  const userId = _g.userId;
  const { token } = await params;

  // Read the body first so a revocation during upload takes effect before cloning.
  let body: any = {};
  try { body = await request.json(); } catch { /* swallow */ }
  const customName = typeof body?.name === 'string' ? body.name.trim().slice(0, 40) : '';

  const found = await readSharedStructure(token);
  if (!found) {
    return NextResponse.json({ error: '分享链接不存在或已过期' }, { status: 404 });
  }
  const isSelfClone = found.token.ownerUserId === userId;
  const baseName = customName || `${found.asset.name} (克隆自分享)`;

  try {
    const newAsset = await createGlobalAsset({
      userId,
      type: 'template',
      name: baseName,
      description: found.asset.description,
      tags: [...found.asset.metadata.tags, '匿名模板'],
      metadata: {
        ...(found.asset.metadata || {}),
        clonedAt: new Date().toISOString(),
      },
    });
    await incrementCloneCount(token);
    return NextResponse.json({
      newAssetId: newAsset.id,
      newAssetName: newAsset.name,
      isSelfClone,
    });
  } catch (e) {
    console.warn('[shared-template-clone] failed');
    return NextResponse.json(
      { error: '克隆失败' },
      { status: 500 },
    );
  }
}
