/**
 * POST /api/templates/[id]/rate · v9.7.16 — 用户给模板评分(1-5,去重)。
 */
import { NextResponse } from 'next/server';
import { getTemplate } from '@/lib/repos/template-repo';
import { requireUser } from '@/lib/auth-guard';
import { rateTemplate } from '@/lib/repos/template-repo';

export const runtime = 'nodejs';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { rating?: number };
  const rating = Number(body?.rating);
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    return NextResponse.json({ error: 'rating 需 1-5' }, { status: 400 });
  }
  const auth = requireUser(request);
  if (!auth.ok) return NextResponse.json({ message: auth.message }, { status: auth.status });
  const { userId } = auth;
  if ((await getTemplate(id))?.visibility !== 'public') return NextResponse.json({ error: '模板不存在' }, { status: 404 });
  const agg = await rateTemplate(id, userId, rating);
  if (!agg) return NextResponse.json({ error: '模板不存在' }, { status: 404 });
  return NextResponse.json({ ok: true, ...agg, yourRating: Math.round(rating) });
}
