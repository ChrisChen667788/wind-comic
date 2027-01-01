import { generalAssetFilter, isGeneralAssetType, privateAssetTypes } from '@/lib/asset-visibility';
import { NextRequest, NextResponse } from 'next/server';
import { getDbDriver } from '@/lib/db-driver';
import { nanoid } from 'nanoid';
import { normalizeAssetRow } from '@/lib/asset-storage';
import { createAsset } from '@/lib/repos/asset-repo';
import { requireProjectAccess } from '@/lib/auth-guard';

export const runtime = 'nodejs';

// 获取项目资产
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  // v12.230(鉴权复扫收口):v12.218「鉴权总修」只修了对抗报告点名的端点,未系统复扫
  // projects/[id]/** —— 本路由当时漏网,任何人知道 projectId 即可调用。
  const _g = await requireProjectAccess(request, projectId, 'view');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });


  try {
    const assets = await getDbDriver().query(
      `SELECT * FROM project_assets WHERE project_id = ? AND ${generalAssetFilter} ORDER BY type, shot_number`,
      [projectId, ...privateAssetTypes]);

    const parsed = (assets as any[]).map(a => {
      const { mediaUrls, persistentUrl } = normalizeAssetRow(a);
      return {
        ...a,
        data: JSON.parse(a.data || '{}'),
        mediaUrls,
        persistentUrl,
        shotNumber: a.shot_number,
        createdAt: a.created_at,
        updatedAt: a.updated_at,
        projectId: a.project_id,
      };
    });

    return NextResponse.json(parsed);
  } catch (error) {
    return NextResponse.json({ error: '获取资产失败' }, { status: 500 });
  }
}

// 创建资产
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  // v12.230(鉴权复扫收口):v12.218「鉴权总修」只修了对抗报告点名的端点,未系统复扫
  // projects/[id]/** —— 本路由当时漏网,任何人知道 projectId 即可调用。
  const _g = await requireProjectAccess(request, projectId, 'edit');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });

  const body = await request.json().catch(() => null);
  if (!isGeneralAssetType(body?.type)) {
    return NextResponse.json({ error: '不支持的素材类型' }, { status: 400 });
  }
  if (String(body?.type) === 'video-capabilities') {
    return NextResponse.json({ message: '开机参数由系统保存' }, { status: 400 });
  }

  try {
    const id = nanoid();
    const timestamp = new Date().toISOString();

    await createAsset({
      id, projectId, type: body.type, name: body.name,
      data: body.data || {}, mediaUrls: body.mediaUrls || [],
      shotNumber: body.shotNumber || null, version: 1,
    });

    return NextResponse.json({ id, projectId, ...body, version: 1, createdAt: timestamp, updatedAt: timestamp });
  } catch (error) {
    return NextResponse.json({ error: '创建资产失败' }, { status: 500 });
  }
}
