/**
 * v9.1.3 — AI 竖屏封面候选端点.
 *
 * GET  → 已落库的封面候选 (project_assets type='cover-candidates') 或 {candidates:[], safeArea}
 * POST → 读剧本(片名/主角) + 项目画风 → buildCoverPrompts(3) → MiniMax image-01 (9:16)
 *        → 覆盖落库 → 返回 {candidates, safeArea, degraded, characterRef}
 *        issue #2 后续:主角有图(用户传的或定妆图)就照着画(image-01 的主体参考);原来只按文字写「protagonist 某某」,
 *        封面上的人和片子里的对不上。本机存的图先转成内嵌图(官方:image_file 收公网 URL 或 Base64 Data URL)。
 *
 * 出图费时/耗额度; 单张失败不拖累其他 (Promise.allSettled); 全失败 → 502。
 */
import { NextRequest, NextResponse } from 'next/server';
import { listAssetsByType, deleteAssetsByType, createAsset } from '@/lib/repos/asset-repo';
import { getProject } from '@/lib/repos/project-repo';
import { API_CONFIG } from '@/lib/config';
import {
  buildCoverPrompts, pickProtagonist, getTitleSafeArea, COVER_ASPECT,
  type CoverCandidate,
} from '@/lib/cover-candidates';
import { requireProjectAccess } from '@/lib/auth-guard';
import { pickScriptAsset } from '@/lib/script-asset';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // v12.230(鉴权复扫收口):v12.218「鉴权总修」只修了对抗报告点名的端点,
  // 未系统复扫 projects/[id]/** —— 本路由当时漏网,任何人知道 projectId 即可调用。
  const _g = await requireProjectAccess(request, id, 'view');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });

  const safeArea = getTitleSafeArea();
  const rows = await listAssetsByType(id, 'cover-candidates');
  if (!rows.length) return NextResponse.json({ candidates: [], safeArea });
  try {
    const d = JSON.parse(rows[0].data || '{}');
    return NextResponse.json({ candidates: d.candidates || [], safeArea: d.safeArea || safeArea, title: d.title, generatedAt: d.generatedAt, characterRef: d.characterRef });
  } catch {
    return NextResponse.json({ candidates: [], safeArea });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // v12.230(鉴权复扫收口):v12.218「鉴权总修」只修了对抗报告点名的端点,
  // 未系统复扫 projects/[id]/** —— 本路由当时漏网,任何人知道 projectId 即可调用。
  const _g = await requireProjectAccess(request, id, 'edit');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });

  const proj = await getProject(id);
  if (!proj) return NextResponse.json({ error: '项目不存在' }, { status: 404 });

  // 片名 / 主角 (剧本优先, project meta 兜底) + 画风
  let title = (proj.title || '').trim();
  let protagonist = '';
  const mainScript = pickScriptAsset(await listAssetsByType(id, 'script')).row; // 取主稿:第一条可能是翻译稿
  if (mainScript) {
    try {
      const d = JSON.parse(mainScript.data || '{}');
      if (d.title) title = String(d.title).trim();
      protagonist = pickProtagonist(d.shots);
    } catch { /* 用 project meta 兜底 */ }
  }
  if (!title) {
    return NextResponse.json({ error: '该项目还没有片名/剧本, 先生成剧本再做封面' }, { status: 400 });
  }
  const style = String((proj as any).style_id || (proj as any).styleId || '').trim();

  if (!API_CONFIG.minimax.apiKey) {
    return NextResponse.json({ error: 'MINIMAX_API_KEY 未配置, 封面依赖 MiniMax image-01 出图' }, { status: 422 });
  }

  // 封面上画谁、照哪张图(用户锁的主角优先,其次剧本里出场最多的人;图:用户传的 > 定妆图)
  const { loadProjectCast, coverSubject } = await import('@/lib/character-refs');
  const { toEngineRef } = await import('@/lib/engine-refs');
  const who = coverSubject((await loadProjectCast(id)).cast, protagonist || undefined);
  const ref = who.imageUrl ? await toEngineRef(who.imageUrl) : null;
  const characterRef = {
    name: who.name || protagonist || undefined,
    used: !!ref,
    source: ref ? (who.fromUser ? 'user' : 'designed') : undefined,
    note: ref
      ? `照着${who.name ? `「${who.name}」` : '主角'}的${who.fromUser ? '形象图' : '定妆图'}画`
      : who.imageUrl ? '主角的图读不出来,这次按文字画' : undefined,
  };

  const comps = buildCoverPrompts({ title, protagonist: characterRef.name || '', style, count: 3, withReference: !!ref });

  // 并行出 3 张 9:16; 单张失败不拖累其他
  const { MinimaxService } = await import('@/services/minimax.service');
  const svc = new MinimaxService();
  // 带图出失败(图过期、引擎拒收)时这一张退回按文字画,并标出来 —— 封面整组出不来比没带上角色图更糟
  const refDropped = new Set<number>();
  const settled = await Promise.allSettled(
    comps.map(async (c, i) => {
      if (!ref) return svc.generateImage(c.prompt, { aspectRatio: COVER_ASPECT });
      try {
        return await svc.generateImageWithRefs(c.prompt, [ref], { aspectRatio: COVER_ASPECT });
      } catch (e) {
        console.warn(`[covers] ${c.key} 带主角图出失败,这一张按文字画:`, e instanceof Error ? e.message.slice(0, 120) : e);
        refDropped.add(i);
        return svc.generateImage(c.prompt, { aspectRatio: COVER_ASPECT });
      }
    }),
  );
  const candidates: CoverCandidate[] = comps.map((c, i) => {
    const r = settled[i];
    if (r.status === 'fulfilled' && r.value && !String(r.value).startsWith('data:')) {
      return { ...c, imageUrl: String(r.value), ...(refDropped.has(i) ? { refDropped: true } : {}) };
    }
    const reason = r.status === 'rejected'
      ? (r.reason instanceof Error ? r.reason.message : String(r.reason))
      : '出图返回空';
    return { ...c, error: reason.slice(0, 200) };
  });

  const safeArea = getTitleSafeArea();
  const ok = candidates.filter((c) => c.imageUrl);
  const dropped = ok.filter((c) => c.refDropped).length;
  if (dropped) characterRef.note = `${characterRef.note};其中 ${dropped} 张没带上(引擎没收这张图),是按文字画的`;
  const degraded = ok.length < candidates.length;

  // 覆盖落库 (一项目一组封面候选)
  const data = { candidates, safeArea, title, protagonist: characterRef.name || protagonist, characterRef, generatedAt: new Date().toISOString() };
  await deleteAssetsByType(id, 'cover-candidates');
  await createAsset({
    projectId: id, type: 'cover-candidates', name: '封面候选', data,
    mediaUrls: ok.map((c) => c.imageUrl!),
  });

  if (ok.length === 0) {
    return NextResponse.json({ candidates, safeArea, degraded: true, characterRef, error: '全部封面出图失败, 请稍后重试' }, { status: 502 });
  }
  return NextResponse.json({ candidates, safeArea, degraded, characterRef });
}
