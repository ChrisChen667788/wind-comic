/**
 * GET /api/templates/[id] · v9.6.8 — 取单个模板(详情 / 一键起片预填读 payload)。
 */
import { versionSummary } from '@/lib/template-revisions';
import { marketCard } from '@/lib/template-public';
import { NextResponse } from 'next/server';
import { getTemplate } from '@/lib/repos/template-repo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const template = await getTemplate(id);
  if (template?.visibility !== 'public') return NextResponse.json({ error: '模板不存在' }, { status: 404 });
  const card = marketCard(template);
  if (new URL(_request.url).searchParams.get('compare') === '1') {
    const previousId = card.defaults && template.payload?.revision?.parent;
    const previous = previousId && previousId !== id ? await getTemplate(previousId) : null;
    if (!previous || previous.visibility !== 'public' || !template.ownerId || template.ownerId !== previous.ownerId) {
      return NextResponse.json({ error: '旧版暂不可用。' }, { status: 404 });
    }
    const old = versionSummary(marketCard(previous));
    const current = versionSummary(card);
    if (current.version !== old.version + 1) return NextResponse.json({ error: '版本记录不连续。' }, { status: 409 });
    return NextResponse.json({ old, current });
  }
  return NextResponse.json({ template: card });
}
