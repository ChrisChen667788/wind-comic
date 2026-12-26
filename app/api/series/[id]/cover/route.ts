/**
 * POST /api/series/[id]/cover (阶段二十六 · v12.25.0) —— 生成季封面(系列主视觉海报)。
 * 用锚点集的画风(styleBible 作 sref)+ 系列名生成一张电影感 key art,存为锚点集的 `season_cover` 资产。
 * issue #2 后续:主角有图(用户传的或定妆图)就带着它出(cref);原来只带画风,海报上的人和剧里的对不上。
 * 本机存的图先转成内嵌图,只交给收得下内嵌图的引擎;谁都没画成才退回按文字画,并在返回里说明。
 * 安全:登录 + 只动本人系列。计费护栏:走主图生成,粗估 ¥0.3。
 */
import { withBudgetHold, type BudgetHold } from '@/lib/budget-hold';
import { NextResponse } from 'next/server';
import { getUserFromRequest } from '../../../auth/lib';
import { listSeriesEpisodes } from '@/lib/repos/series-repo';
import { listAssetsByType, upsertAsset } from '@/lib/repos/asset-repo';
import { persistAsset } from '@/lib/asset-storage';
import { parseProjectAspect } from '@/lib/orchestrator-project-context';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

function urlOf(a: any): string | undefined {
  if (!a) return undefined;
  if (a.persistent_url) return a.persistent_url;
  try { const m = JSON.parse(a.media_urls || '[]'); return Array.isArray(m) ? m[0] : undefined; } catch { return undefined; }
}
const seriesName = (title: string) => (title || '').split(' 第')[0].trim() || '系列剧';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withBudgetHold(hold => postWithBudget(request, { params }, hold));
}

async function postWithBudget(request: Request, { params }: { params: Promise<{ id: string }> }, hold: BudgetHold) {
  const { id } = await params;
  const payload = getUserFromRequest(request);
  if (!payload?.sub) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const eps = await listSeriesEpisodes(id, payload.sub);
  if (eps.length === 0) return NextResponse.json({ error: '系列无剧集(或非本人)' }, { status: 404 });
  const anchor = eps[0];

  const { assertBudget } = await import('@/lib/budget-enforce');
  const b = await assertBudget({ userId: payload.sub, pendingCostCny: 0.3, hold });
  if (!b.allow) return NextResponse.json({ error: b.guard.message, code: 'budget_exceeded', guard: b.guard }, { status: 402 });

  // styleBible 作 sref 锁画风(没有则纯文生)
  const styleRef = urlOf((await listAssetsByType(anchor.id, 'styleBible'))[0]);
  const name = seriesName(anchor.title);
  // 主角:锚点集里用户锁的主角优先,其次剧本里出场最多的人;图:用户传的 > 定妆图
  const { loadProjectCast, coverSubject } = await import('@/lib/character-refs');
  const { pickProtagonist } = await import('@/lib/cover-candidates');
  const { cast, shots } = await loadProjectCast(anchor.id);
  const who = coverSubject(cast, pickProtagonist(shots as Array<{ characters?: unknown }> | undefined) || undefined);
  const { toEngineRefs } = await import('@/lib/engine-refs');
  const { refs } = await toEngineRefs({ cref: who.imageUrl, sref: styleRef });
  const subject = refs.cref ? ' The protagonist on the poster must be the same person as in the character reference image: same face, hairstyle and outfit.' : '';
  const prompt = `Cinematic key art poster for a drama series titled "${name}". Bold dramatic composition, strong focal subject, space for title at top, moody cinematic lighting, high contrast, ultra-detailed, masterpiece.${subject} No text, no watermark.`;

  try {
    await import('@/lib/image-providers/builtins');
    const { dispatchImageGenerate } = await import('@/lib/image-providers/registry');
    const { countUsableRefs, hasInlineRefs } = await import('@/lib/image-providers/refs');
    // v13.3:锚点集画幅经 parseProjectAspect 读(与各生成入口同一判据)—— 修前旧库里的 2.35:1 原样交给出图引擎,MiniMax 会出成 1:1
    const base = { prompt, aspectRatio: parseProjectAspect(anchor.aspect) ?? '9:16', sref: refs.sref };
    const withChar = { ...base, ...(refs.cref ? { cref: refs.cref } : {}) };
    let gen = await dispatchImageGenerate(withChar, { refCount: countUsableRefs(withChar), inlineRefs: hasInlineRefs(withChar), refsRequired: !!refs.cref });
    let characterNote = refs.cref ? `照着${who.name ? `「${who.name}」` : '主角'}的${who.fromUser ? '形象图' : '定妆图'}画` : who.imageUrl ? '主角的图读不出来,这次按文字画' : '';
    if (!gen.result?.imageUrl && refs.cref) {
      // 带着主角图谁都没画成(没有收得下的引擎、或都失败了)→ 不带主角图再出一次,并说出来
      const again = await dispatchImageGenerate(
        { ...base, prompt: prompt.replace(subject, '') },
        { refCount: countUsableRefs(base), inlineRefs: hasInlineRefs(base) },
      );
      gen = { result: again.result, tried: [...gen.tried, ...again.tried] };   // 两轮都失败时报错里两轮的原因都要有
      if (again.result?.imageUrl) characterNote = '带着主角的图没有引擎画成,这张按文字画的,海报上的人可能和剧里不一样';
    }
    if (!gen.result?.imageUrl) {
      return NextResponse.json({ error: '封面生成失败: ' + gen.tried.map((t: any) => t.error).join(' | ').slice(0, 160) }, { status: 502 });
    }
    const persisted = await persistAsset(gen.result.imageUrl, { ext: '.png' }).catch(() => null);
    const coverUrl = persisted?.url || gen.result.imageUrl;
    await upsertAsset({ projectId: anchor.id, type: 'season_cover', name: '季封面', data: { seriesId: id, name }, mediaUrls: [coverUrl], persistentUrl: persisted?.url || null });
    return NextResponse.json({ ok: true, coverUrl, ...(characterNote ? { note: characterNote } : {}) });
  } catch (e) {
    return NextResponse.json({ error: '封面生成失败: ' + (e instanceof Error ? e.message : String(e)).slice(0, 160) }, { status: 502 });
  }
}
