import { approvedDescription } from '@/lib/repos/product-facts';
import { brandCopy, sameBrandRun } from '@/lib/brand-kits';
import { brandEndCard } from '@/lib/repos/brand-kits';
/**
 * /api/projects/[id]/publish-package (v12.3.0) — 一键成片打包(阶段二十二)。
 *
 * GET ?platform=<douyin|...> → 把已建好的散件组装成「可直发包」:
 *   分发文案(distribution PlatformPack)+ 成片(final_video)+ 封面(cover-candidates)
 *   + 平台规格(aspect/字数上限)→ buildPublishPackage。
 * 缺件不报错,写进 warnings;附 exportHint(让前端一键导该平台 aspect 成片)。
 * 读免鉴权(与项目其它只读端点一致;真发布动作 v12.3.1 才加 auth+gate)。
 */
import { getDbDriver } from '@/lib/db-driver';
import { getPlatformSpec, isPlatformId, type PlatformPack } from '@/lib/distribution';
import { buildPublishPackage, resolveCoverChain } from '@/lib/publish-package';
import { NextResponse } from 'next/server';
import { requireProjectAccess } from '@/lib/auth-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function parse(raw: string | null | undefined): any {
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // v12.230(鉴权复扫收口):v12.218「鉴权总修」只修了对抗报告点名的端点,
  // 未系统复扫 projects/[id]/** —— 本路由当时漏网,任何人知道 projectId 即可调用。
  const _g = await requireProjectAccess(request, id, 'view');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });

  const platform = new URL(request.url).searchParams.get('platform') || '';
  if (!isPlatformId(platform)) {
    return NextResponse.json({ error: `platform 必须是 ${'douyin/kuaishou/shipinhao/xiaohongshu/youtube_shorts/bilibili/tiktok'}` }, { status: 400 });
  }
  const spec = getPlatformSpec(platform)!;

  // 分发文案包 → 找该平台的 PlatformPack
  const distRow = await getDbDriver().get(`SELECT data FROM project_assets WHERE project_id = ? AND type = 'distribution' ORDER BY version DESC LIMIT 1`, [id]) as any;
  const distData = parse(distRow?.data);
  const pack: PlatformPack | null = Array.isArray(distData?.platforms)
    ? (distData.platforms.find((p: any) => p?.platform === platform) ?? null) : null;

  // 成片
  const finalRow = await getDbDriver().get(`SELECT media_urls, persistent_url, data FROM project_assets WHERE project_id = ? AND type = 'final_video' ORDER BY version DESC LIMIT 1`, [id]) as any;
  const finalUrls = parse(finalRow?.media_urls) || [];
  const finalVideoUrl = finalRow?.persistent_url || finalUrls[0] || null;

  // 封面链(v12.114):定版 chosen-cover > AnyText 中文设计封面 > 候选首张
  const chosenRow = await getDbDriver().get(`SELECT persistent_url, media_urls FROM project_assets WHERE project_id = ? AND type = 'chosen-cover' ORDER BY version DESC LIMIT 1`, [id]) as any;
  const anytextRow = await getDbDriver().get(`SELECT persistent_url, media_urls FROM project_assets WHERE project_id = ? AND type = 'anytext_cover' ORDER BY version DESC LIMIT 1`, [id]) as any;
  const covRow = await getDbDriver().get(`SELECT data FROM project_assets WHERE project_id = ? AND type = 'cover-candidates' ORDER BY version DESC LIMIT 1`, [id]) as any;
  const cands = parse(covRow?.data)?.candidates;
  const coverChain = resolveCoverChain({
    chosen: chosenRow?.persistent_url || (parse(chosenRow?.media_urls) || [])[0] || null,
    anytext: anytextRow?.persistent_url || (parse(anytextRow?.media_urls) || [])[0] || null,
    candidateFirst: Array.isArray(cands) && cands.length ? (cands[0]?.imageUrl || cands[0]?.url || null) : null,
  });
  const coverUrl = coverChain.url;


  // ═══ v12.90.0 广告工厂产物并包 ═══
  // 散落的新件一站取齐:发布文案(v12.84)/发布预检+质检健康分(v12.85/66)/A-B 变体与选胜(v12.69/88)。
  const copyRow = await getDbDriver().get(`SELECT data FROM project_assets WHERE project_id = ? AND type = 'publish_copy' ORDER BY version DESC LIMIT 1`, [id]) as any;
  const publishCopy = parse(copyRow?.data) || null;
  const qrRow = await getDbDriver().get(`SELECT data FROM project_assets WHERE project_id = ? AND type = 'quality_report' ORDER BY version DESC LIMIT 1`, [id]) as any;
  const qualityReport = parse(qrRow?.data) || null;
  const preflight = qualityReport?.preflight?.find?.((p: any) => p.platform === platform) || null;
  const varRows = await getDbDriver().query(`SELECT shot_number, name, persistent_url, media_urls, data FROM project_assets WHERE project_id = ? AND type = 'ab_variant' ORDER BY shot_number ASC`, [id]) as any[];
  const finalData = parse(finalRow?.data);
  const brandRun = finalData?.brandRun;
  const card = brandRun === undefined ? null : await brandEndCard(id, brandRun);
  if (brandRun !== undefined && !card) {
    return NextResponse.json({message:'品牌资料或授权已变动，请核对后重新制作。'}, {status:409});
  }
  // Covers, freeform copy and quality reports from a different cut have no brand provenance.
  const copy = card ? brandCopy(card) : publishCopy;
  const facts = card ? await approvedDescription(id,brandRun,spec.descMaxLen) : null;
  if (card && !facts) return NextResponse.json({message:'商品资料已更新，请刷新。'}, {status:409});
  const scopedPack: PlatformPack | null = card
    ? { platform: spec.id, label: spec.label, titles: copy.titles, tags: [], description: facts?.description ?? '', hook: '', tips: '' }
    : pack;
  const bundle = buildPublishPackage(spec, scopedPack, {finalVideoUrl, coverUrl:card ? null : coverUrl});
  if (facts?.excluded) {
    bundle.warnings.push('有 '+facts.excluded+' 条商品资料超出本渠道字数限制。已保留适用条件，整条暂不使用。');
    bundle.ready = false;
  }
  const abVariants = varRows.filter(v => sameBrandRun(brandRun, parse(v.data)?.brandRun)).map((v) => ({
    variant: v.shot_number,
    hookTitle: parse(v.data)?.hookTitle || v.name,
    url: v.persistent_url || (parse(v.media_urls) || [])[0] || null,
    chosen: finalData?.chosenVariant === v.shot_number,
  }));

  return NextResponse.json({
    ...bundle,
    ...(brandRun ? {brandRun} : {}),
    hasDistributionPack: !card && !!pack,
    publishCopy: copy,                                     // v12.84 标题/话题/封面题(已合规净化)
    preflight: card ? null : preflight,                                       // v12.85 该平台硬指标核对(可能 null=未预检)
    qualityHealthScore: card ? null : qualityReport?.healthScore ?? null, // v12.66 质检健康分
    abVariants,                                      // v12.69/88 变体清单 + 谁被选胜
    coverSource: card ? null : coverChain.source,                  // v12.114 封面来源(chosen/anytext/candidate)
    // 让前端一键导出该平台 aspect 成片(带平台字幕样式)
    exportHint: { endpoint: `/api/projects/${id}/export-platform`, method: 'POST', body: { aspect: spec.aspect, subtitlePlatform: 'default' } },
  });
}
