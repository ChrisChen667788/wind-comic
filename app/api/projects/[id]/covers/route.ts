/**
 * v9.1.3 — AI 竖屏封面候选端点.
 *
 * GET  → 已落库的封面候选 (project_assets type='cover-candidates') 或 {candidates:[], safeArea}
 * POST → 读剧本(片名/主角) + 项目画风 → buildCoverPrompts(3) → 图像注册表(9:16;issue #11 后续:原来写死 MiniMax image-01,没配就 422)
 *        → 覆盖落库 → 返回 {candidates, safeArea, degraded, characterRef}
 *        issue #2 后续:主角有图(用户传的或定妆图)就照着画(image-01 的主体参考);原来只按文字写「protagonist 某某」,
 *        封面上的人和片子里的对不上。本机存的图先转成内嵌图(官方:image_file 收公网 URL 或 Base64 Data URL)。
 *
 * 出图费时/耗额度; 单张失败不拖累其他 (Promise.allSettled); 全失败 → 502。
 */
import { NextRequest, NextResponse } from 'next/server';
import { listAssetsByType, deleteAssetsByType, createAsset } from '@/lib/repos/asset-repo';
import { getProject } from '@/lib/repos/project-repo';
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

const NO_ENGINE = '没有可用的出图引擎 —— 配一家出图服务的密钥(MiniMax / GPT Image / Gemini / FLUX 网关 / Midjourney 任一)';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // v12.230(鉴权复扫收口):v12.218「鉴权总修」只修了对抗报告点名的端点,
  // 未系统复扫 projects/[id]/** —— 本路由当时漏网,任何人知道 projectId 即可调用。
  const _g = await requireProjectAccess(request, id, 'spend');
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
  const textComps = ref ? buildCoverPrompts({ title, protagonist: characterRef.name || '', style, count: 3, withReference: false }) : comps;

  // 并行出 3 张 9:16,走图像注册表(配了哪家用哪家,和季封面同一入口);单张失败不拖累其他
  await import('@/lib/image-providers/builtins');
  const { dispatchImageGenerate } = await import('@/lib/image-providers/registry');
  const { countUsableRefs, hasInlineRefs } = await import('@/lib/image-providers/refs');
  const { persistAsset } = await import('@/lib/asset-storage');
  // 带图出没画成(没有收得下这张图的引擎、图过期、引擎拒收)时这一张退回按文字画,并标出来 —— 封面整组出不来比没带上角色图更糟
  const refDropped = new Set<number>();
  const settled = await Promise.allSettled(
    comps.map(async (c, i) => {
      const base = { prompt: c.prompt, aspectRatio: COVER_ASPECT as '9:16' };
      let gen = ref
        ? await dispatchImageGenerate({ ...base, cref: ref }, { refCount: countUsableRefs({ cref: ref }), inlineRefs: hasInlineRefs({ cref: ref }), refsRequired: true })
        : await dispatchImageGenerate(base, { refCount: 0 });
      if (!gen.result?.imageUrl && ref) {
        console.warn(`[covers] ${c.key} 带主角图没画成,这一张按文字画:`, gen.tried.map((t) => t.error).join(' | ').slice(0, 160));
        refDropped.add(i);
        const again = await dispatchImageGenerate({ ...base, prompt: textComps[i].prompt }, { refCount: 0 });
        gen = { result: again.result, tried: [...gen.tried, ...again.tried] };   // 两轮都失败时报错里两轮的原因都要有
      }
      const url = gen.result?.imageUrl;
      if (!url) throw new Error(gen.tried.length ? gen.tried.map((t) => `${t.id}: ${t.error}`).join(' | ') : NO_ENGINE);
      if (!url.startsWith('data:')) return url;
      // GPT Image / Gemini 返回 base64 内嵌图:落盘换成站内地址(原来一律判成「出图返回空」);存不下要如实说,别算成引擎没出图
      const saved = await persistAsset(url, { ext: '.png' }).catch(() => null);
      if (!saved?.url) throw new Error('图已画好,但存不下来(本机存储不可用),这张没能保存');
      return saved.url;
    }),
  );
  const candidates: CoverCandidate[] = comps.map((c, i) => {
    const r = settled[i];
    if (r.status === 'fulfilled' && r.value) {
      return { ...c, ...(refDropped.has(i) ? { prompt: textComps[i].prompt, refDropped: true } : {}), imageUrl: String(r.value) };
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
    // 一家出图引擎都没配:是配置问题,不是「稍后重试」能好的
    if (candidates.every((c) => c.error === NO_ENGINE)) {
      return NextResponse.json({ candidates, safeArea, degraded: true, characterRef, error: NO_ENGINE }, { status: 422 });
    }
    return NextResponse.json({ candidates, safeArea, degraded: true, characterRef, error: '全部封面出图失败, 请稍后重试' }, { status: 502 });
  }
  return NextResponse.json({ candidates, safeArea, degraded, characterRef });
}
