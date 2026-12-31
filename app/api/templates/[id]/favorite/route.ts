/**
 * POST /api/templates/[id]/favorite · v9.7.16 — 收藏 / 取消收藏(body.on)。
 */
import { NextResponse } from 'next/server';
import { getTemplate } from '@/lib/repos/template-repo';
import { requireUser } from '@/lib/auth-guard';
import { toggleFavorite } from '@/lib/repos/template-repo';

export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { on?: boolean };
  const auth = requireUser(request);
  if (!auth.ok) return NextResponse.json({ message: auth.message }, { status: auth.status });
  const { userId } = auth;
  if ((await getTemplate(id))?.visibility !== 'public') return NextResponse.json({ error: '模板不存在' }, { status: 404 });
  const favorited = await toggleFavorite(userId, id, body?.on !== false);
  return NextResponse.json({ ok: true, favorited });
}
