import { NextRequest, NextResponse } from 'next/server';
import { getDbDriver } from '@/lib/db-driver';
import { updateProjectById } from '@/lib/repos/project-repo';
import { nanoid } from 'nanoid';
import { requireProjectAccess } from '@/lib/auth-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * 轻量版项目共享链接
 *
 *  POST /api/projects/:id/share   → 生成/刷新共享 token,返回 shareUrl
 *  DELETE /api/projects/:id/share → 撤销共享
 *  GET  /api/projects/:id/share   → 查看当前共享状态
 *
 * token 直接写 `projects.share_token` 字段。
 * v9.0.2b: share_token/share_created_at 已纳入 canonical schema (lib/db.ts addColumnIfMissing),
 *   不再需要运行时 ensureShareSchema 热加 (那是 SQLite PRAGMA/ALTER, PG 不兼容); 写走 project-repo 双驱动。
 * 共享页由 /app/share/[token]/page.tsx 按 read-only 呈现。
 */

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  // v12.230(鉴权复扫收口):v12.218「鉴权总修」只修了对抗报告点名的端点,未系统复扫
  // projects/[id]/** —— 本路由当时漏网,任何人知道 projectId 即可调用。
  const _g = await requireProjectAccess(request, projectId, 'edit');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });


  const project = await getDbDriver().get('SELECT id FROM projects WHERE id = ?', [projectId]) as any;
  if (!project) return NextResponse.json({ error: 'project not found' }, { status: 404 });

  const token = nanoid(18);
  const createdAt = new Date().toISOString();
  await updateProjectById(projectId, { share_token: token, share_created_at: createdAt });

  return NextResponse.json({
    token,
    shareUrl: `/share/${token}`,
    createdAt,
  });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  // v12.230(鉴权复扫收口):v12.218「鉴权总修」只修了对抗报告点名的端点,未系统复扫
  // projects/[id]/** —— 本路由当时漏网,任何人知道 projectId 即可调用。
  const _g = await requireProjectAccess(request, projectId, 'edit');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });

  await updateProjectById(projectId, { share_token: null, share_created_at: null });
  return NextResponse.json({ ok: true });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  // v12.230(鉴权复扫收口):v12.218「鉴权总修」只修了对抗报告点名的端点,未系统复扫
  // projects/[id]/** —— 本路由当时漏网,任何人知道 projectId 即可调用。
  const _g = await requireProjectAccess(request, projectId, 'view');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });

  const row = await getDbDriver().get('SELECT share_token, share_created_at FROM projects WHERE id = ?', [projectId]) as any;
  if (!row) return NextResponse.json({ error: 'project not found' }, { status: 404 });
  if (!row.share_token) return NextResponse.json({ enabled: false });
  return NextResponse.json({
    enabled: true,
    token: row.share_token,
    shareUrl: `/share/${row.share_token}`,
    createdAt: row.share_created_at,
  });
}
