/**
 * POST /api/projects/[id]/regenerate-storyboard · v2.23 P0.2
 *
 * 单镜分镜图重生 — 用户在 workshop 里改 prompt + 调引擎后重跑.
 *
 * body: {
 *   shotNumber: number,
 *   customPrompt: string,        // 用户改后的 prompt (会被 optimize + 加 --no text)
 *   useStyleBible?: boolean,     // 默认 true — 用项目的 Style Bible 作首位 sref
 *   useCref?: boolean,           // 默认 true — 用主角图作 cref
 *   aspectRatio?: '16:9'|'9:16'|...   // 缺省 = 项目画幅(v12.467)
 * }
 *
 * 200 → SSE stream:
 *   data: { type: 'status', message: ... }
 *   data: { type: 'complete', shotNumber, imageUrl, prompt }
 *   data: { type: 'error', message }
 *
 * 预览和生成都要求项目编辑权限。
 */

import { NextRequest } from 'next/server';
import { getDbDriver } from '@/lib/db-driver';
import { createAsset, listAssetsByType } from '@/lib/repos/asset-repo';
import { traceReferences } from '@/lib/reference-trace-server';
import type { ReferenceTrace } from '@/lib/reference-trace';
import { persistAsset } from '@/lib/asset-storage';
import { requireProjectAccess } from '@/lib/auth-guard';
import { PROJECT_CONTEXT_COLUMNS, parseProjectContext, type ProjectContext } from '@/lib/orchestrator-project-context';
import { castFromProject, loadShotCast, storyboardCrefs } from '@/lib/character-refs';
import { toEngineRef } from '@/lib/engine-refs';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RegenInput {
  previewReferences?: boolean;
  textPurpose?: 'frame';
  onScreenText?: string;
  referenceReview?: unknown;
  shotNumber: number;
  customPrompt: string;
  useStyleBible?: boolean;
  useCref?: boolean;
  aspectRatio?: string;
  /** v2.24 B: 用户上传的参考图 URL — 作 sref 优先于 Style Bible */
  referenceImageUrl?: string;
  /** v12.136 issue #2:草图锁 —— 开启则用该镜 storyboard-sketch(或 sketchUrl)锁构图 */
  sketchLock?: boolean;
  sketchUrl?: string;
  sketchMeta?: { shotSize?: string; angle?: string; movement?: string };
  /**
   * v12.409 · 审计驱动的修复上下文。给了这三项,本端点才可能走 Kontext 局部重绘;
   * 不给则一律整张重生(与历史行为完全一致,零回归)。
   *
   * v12.408 建好了 `repair-strategy` 的分流,却**没有任何调用方** ——
   * 我在那一版的说明里写「造好不接线正是这一版要治的病」,然后自己就没接。
   * 竞品复核的 agent 逐处 grep 后当场指出:`editImage()` 全仓零命中。
   * 这一版把它真正接通。
   */
  repair?: {
    /** 要在其上做局部重绘的底图(通常是本镜上一版分镜图) */
    baseImageUrl: string;
    /** Vision Audit 给的分数 */
    score: number;
    /** 最弱维度 —— 决定「局部改」还是「整体重来」 */
    weakestDimension?: 'sceneMatch' | 'actionMatch' | 'moodMatch' | 'composition' | null;
    /** 针对性修补提示 */
    focusHint?: string;
  };
}

/** 项目上下文(画风、主角图、锁定角色、画幅)+ Style Bible。和单镜重生、自愈补拍读同一份列,不再自己少读几列。 */
async function getProjectContext(projectId: string): Promise<ProjectContext & { styleAnchorUrl: string | null }> {
  let ctx: ProjectContext = { lockedCharacters: [] };
  let styleAnchorUrl: string | null = null;
  try {
    ctx = parseProjectContext(await getDbDriver().get(`SELECT ${PROJECT_CONTEXT_COLUMNS} FROM projects WHERE id = ?`, [projectId]) as any);
    // 查 Style Bible — saveAsset(projectId, 'styleBible', ...) 把 url 存进 media_urls[0]
    const bibleRow = await getDbDriver().get(
      `SELECT media_urls FROM project_assets
       WHERE project_id = ? AND type = 'styleBible'
       ORDER BY created_at DESC LIMIT 1`, [projectId]) as { media_urls?: string } | undefined;
    if (bibleRow?.media_urls) {
      try {
        const arr = JSON.parse(bibleRow.media_urls);
        if (Array.isArray(arr) && arr[0]) styleAnchorUrl = arr[0];
      } catch { /* ignore */ }
    }
  } catch (e) {
    console.warn('[regen-sb] failed to load project context:', e);
  }
  return { ...ctx, styleAnchorUrl };
}

async function persistStoryboard(projectId: string, shotNumber: number, imageUrl: string, prompt: string, referenceTrace: ReferenceTrace, onScreenText?: string): Promise<void> {
  try {
    // v12.343:名叫 persistStoryboard,却只写了 DB 行 —— 图片本身从没落过盘。
    // 存进去的是引擎外链(hailuo-*.aliyuncs.com 之类),几天后 403,于是「重生成功」
    // 的分镜过一阵就全变裂图。owner 那 30 个项目的老素材正是这样一批一批失效的。
    // 主管线 create-pipeline 一直走 persistAsset,只有这条重生路径漏接。
    const persisted = await persistAsset(imageUrl).catch(() => null);
    const finalUrl = persisted?.url || imageUrl;
    if (!persisted) console.warn('[regen-sb] 落盘失败，外链会过期。');

    // 更新该 shot_number 对应的 storyboard asset (insert new row, 保留历史)
    const id = `sb-${projectId}-${shotNumber}-${Date.now()}`;
    await createAsset({
      id, projectId, type: 'storyboard', name: `Shot ${shotNumber} (re-gen)`,
      mediaUrls: [finalUrl],
      persistentUrl: persisted?.url || null,
      data: { prompt, referenceTrace, ...(onScreenText ? { onScreenText } : {}), regenerated: true, regeneratedAt: new Date().toISOString() },
      shotNumber,
    });
  } catch (e) {
    console.warn('[regen-sb] persist failed:', e);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: projectId } = await params;
  // v12.230(鉴权复扫收口):v12.218「鉴权总修」只修了对抗报告点名的端点,未系统复扫
  // projects/[id]/** —— 本路由当时漏网,任何人知道 projectId 即可调用。
  const _g = await requireProjectAccess(request, projectId, 'spend');
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });

  let body: RegenInput;
  try { body = await request.json(); }
  catch { return new Response('Invalid JSON', { status: 400 }); }

  const { shotNumber, customPrompt, useStyleBible, useCref, aspectRatio, referenceImageUrl, sketchLock, sketchUrl: bodySketchUrl, sketchMeta, repair } = body;
  const preview = body.previewReferences === true;
  const inFrame = body.textPurpose === 'frame';
  const wording = typeof body.onScreenText === 'string' ? body.onScreenText.trim() : '';
  let requestedGlyph: import('@/lib/text-in-frame').GlyphEngine | undefined;
  if ((!inFrame && (body.textPurpose !== undefined || body.onScreenText !== undefined))
    || (inFrame && (repair || (!preview && (!wording || wording.length > 160 || !body.referenceReview))))) {
    return new Response('Invalid text purpose or content', { status: 400 });
  }
  if (!Number.isInteger(shotNumber) || shotNumber < 1) {
    return new Response('shotNumber required', { status: 400 });
  }
  if (!preview && (!customPrompt || typeof customPrompt !== 'string' || customPrompt.trim().length < 5)) {
    return new Response('customPrompt too short (min 5 chars)', { status: 400 });
  }
  if (!preview && customPrompt.length > 2000) {
    return new Response('customPrompt too long (max 2000)', { status: 400 });
  }
  // v2.24 B: 校验上传参考图 URL — 必须 http(s) (data: URI 应该在客户端先走 /api/upload 落盘)
  if (referenceImageUrl != null && typeof referenceImageUrl !== 'string') return new Response('Invalid image', { status: 400 });
  if (referenceImageUrl) {
    // 本机存储的部署,上传完拿到的就是站内地址 —— 原来只放行 http,这个功能在那种部署上必然 400
    if (!/^(https?:\/\/|\/api\/serve-file\?)/.test(referenceImageUrl)) {
      return new Response('referenceImageUrl must be http or /api/serve-file URL (upload first)', { status: 400 });
    }
  }

  const ctx = await getProjectContext(projectId);
  // 这一镜出场的是谁,就用谁的参考图(原来不管画的是谁都用主角那一张,第 2、3 个锁定角色从不读)
  const { names, ...known } = await loadShotCast(projectId, shotNumber);
  const cast = castFromProject(ctx, known);
  const refs = useCref !== false
    ? storyboardCrefs(names, cast)
    : { extras: [] };
  // v2.24 B: 引用图优先级 — 用户上传的 referenceImage > Style Bible
  // sref 通道: 用户上传 > styleAnchor; cref 不变 (主角脸独立通道)
  const effectiveSref = referenceImageUrl
    || (useStyleBible !== false ? ctx.styleAnchorUrl : undefined)
    || undefined;
  const refImages: string[] = [];
  if (referenceImageUrl) refImages.push(referenceImageUrl);
  if (useStyleBible !== false && ctx.styleAnchorUrl && ctx.styleAnchorUrl !== referenceImageUrl) {
    refImages.push(ctx.styleAnchorUrl);
  }
  for (const u of [refs.cref, ...refs.extras]) if (u && !refImages.includes(u)) refImages.push(u);

  // v12.136(issue #2 草图锁):开启 sketchLock 时用该镜草图锁构图。
  // sketchUrl 优先 body 传入,否则自动取该镜已存的 storyboard-sketch 资产。
  let effectiveSketchUrl: string | undefined = typeof bodySketchUrl === 'string' && /^(https?:\/\/|\/api\/serve-file\?)/.test(bodySketchUrl) ? bodySketchUrl : undefined;
  if (sketchLock === true && !effectiveSketchUrl) {
    try {
      const { assetShotNumber, assetFirstMediaUrl } = await import('@/lib/heal-shots');
      const sketches = await listAssetsByType(projectId, 'storyboard-sketch');
      const mine = sketches.filter((a: any) => assetShotNumber(a) === shotNumber).slice(-1)[0] as any;
      effectiveSketchUrl = (mine && assetFirstMediaUrl(mine)) || undefined; // v12.138:蛇形行兼容(live 抓获)
    } catch { /* 无草图 → 不锁 */ }
  }

  let prepared: import('@/lib/engine-refs').RefSet | undefined;
  if (preview || body.referenceReview !== undefined) {
    try {
      const { inspectStoryboardRefs } = await import('@/lib/storyboard-reference-receipt');
      const result = await inspectStoryboardRefs(
        { cref: refs.cref, sref: effectiveSref, referenceImages: refImages },
        { projectId, shotNumber, weight: refs.cw, names, cast: useCref !== false ? cast : undefined, uploaded: referenceImageUrl,
          style: useStyleBible !== false ? ctx.styleAnchorUrl || undefined : undefined,
          sketchLock: sketchLock === true, sketch: effectiveSketchUrl },
      );
      if (inFrame) {
        const { storyboardGlyph } = await import('@/services/storyboard-glyph');
        const { collectValidRefs } = await import('@/lib/image-router');
        const choice = storyboardGlyph(collectValidRefs({ ...result.refs, allowInline: true }), sketchLock === true, result.receipt.missing);
        result.receipt.glyph = choice;
        if (!preview && !choice.engine) return NextResponse.json({ message: choice.reason }, { status: 409 });
        requestedGlyph = choice.engine || undefined;
      }
      if (preview) return NextResponse.json(result.receipt, { headers: { 'Cache-Control': 'private, no-store' } });
      const { isDeepStrictEqual } = await import('node:util');
      if (!isDeepStrictEqual(body.referenceReview, result.receipt)) {
        return NextResponse.json({message:'参考图可用情况已变，请重新核对。'}, {status:409});
      }
      prepared = result.refs;
      effectiveSketchUrl = result.layout;
    } catch {
      return NextResponse.json({message:'参考图核对失败，请重试。'}, {status:503});
    }
  }


  const { withBudgetHold } = await import('@/lib/budget-hold');
  return withBudgetHold(async reservation => {
    if (requestedGlyph) {
      const { assertBudget } = await import('@/lib/budget-enforce');
      const { estimateImageCostCny } = await import('@/lib/repos/cost-log-repo');
      const budget = await assertBudget({ userId: _g.userId, pendingCostCny: estimateImageCostCny(), hold: reservation });
      if (!budget.allow) return NextResponse.json({ code: 'budget_exceeded' }, { status: 402 });
    }
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start: controller => reservation.run(async () => {
        const send = (type: string, data: any) => {
          try { controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type, data })}\n\n`)); } catch {}
        };

        try {
          send('status', { message: `重生 Shot ${shotNumber} (新 prompt)...` });

          // 用 orchestrator 的 generateImage 走完整路由 (multi-ref router / style anchor / 等)
          const { HybridOrchestrator } = await import('@/services/hybrid-orchestrator');
          const orchestrator = new HybridOrchestrator();
          if (requestedGlyph) {
            orchestrator.setUserId(_g.userId);
            orchestrator.setProjectId(projectId);
          }
          orchestrator.onProgress = (type, data) => { if (type === 'status') send('status', data); };   // 「角色参考没送到」这类提示
          if (ctx.styleId) orchestrator.setUserStyle(ctx.styleId);
          if (useStyleBible !== false && ctx.styleAnchorUrl) {
            // setPreviewSeedImage 复用 (它内部存到 styleAnchorImageUrl 兼容路径? 不, 我们要 setter)
            // 直接走属性注入: 内部 generateImage 会消费 this.styleAnchorImageUrl
            (orchestrator as any).styleAnchorImageUrl = ctx.styleAnchorUrl;
          }
          // v12.467:没传画幅时用项目画幅。此前缺省 16:9 —— 一键成片面板的自动重拍从不传,9:16 项目重拍出横图
          const effectiveAspect: string = aspectRatio || ctx.aspect || '16:9';
          orchestrator.setAspect(effectiveAspect);

          send('status', { message: `调用图像引擎...` });

          // 用户的 customPrompt 先经 sanitize + 加 --no text 等通用负向 prompt
          const { optimizeMidjourneyPrompt, toPlainPrompt } = await import('@/lib/prompt-filter');
          // v12.462:整张重生要带导演台站位。修前只有出视频的路径读舞台(v12.440 接了五条),
          // 分镜图重生直接拿用户那句 prompt 出图 —— 而导演台保存后说的是「该镜后续出片会带上这份站位」,
          // 草图锁的提示也是「重生该镜分镜图时开启草图锁即用它」。站位句要在 optimize 之前加:
          // 它会在末尾追加 `--no text …` 参数,站位句落在参数后面会被当成参数的一部分。
          const { withStageDirective } = await import('@/lib/stage-scene-store');
          // v12.466:项目色彩空间同样在 optimize 之前写;用户这句常是上次落库的成品,旧色彩段会被换掉而不是叠加。
          const { withColorSpace } = await import('@/lib/project-format-store');
          const scene = await withColorSpace(projectId, await withStageDirective(projectId, shotNumber, customPrompt.trim()));
          const { splitMjParams } = await import('@/lib/midjourney-params');
          const finalPrompt = requestedGlyph ? splitMjParams(optimizeMidjourneyPrompt(scene)).text : optimizeMidjourneyPrompt(scene);

          // ── v12.409:审计驱动的修复先走局部重绘 ──────────────────────────
          // 整张重生会把这一镜里**本来已经对的部分**(角色长相、光线、构图)
          // 一起重新掷骰子,常见结果是「修好了动作、人却变样了」。
          // 局部重绘保住已对的部分,也更便宜。
          // 失败则**自动回落整张重生** —— 修不成不能变成这一镜没了。
          const repairBase = await toEngineRef(repair?.baseImageUrl);   // 本机存的底图转成引擎取得到的形式(原来只认 http,本机存储的部署从来走不到局部重绘)
          if (repair && repairBase) {
            const { chooseRepairStrategy } = await import('@/lib/repair-strategy');
            const decision = chooseRepairStrategy({
              shotNumber,
              score: Number(repair.score) || 0,
              priority: 1,
              weakestDimension: repair.weakestDimension ?? null,
              // v13.18:没给 focusHint 时拿的是用户那句出图提示词(`… --ar 16:9 --no text`),局部重绘的 Kontext
              // 不走图像注册表、不认 MJ 参数语法 —— 先转纯文本,`--no X` 改写成「no X」留在原处
              focusHint: toPlainPrompt(repair.focusHint || customPrompt),
            } as any);

            send('status', { message: `Shot ${shotNumber}:${decision.mode === 'edit' ? '局部重绘' : '整张重生'} — ${decision.reason}` });

            if (decision.mode === 'edit' && decision.editPrompt) {
              try {
                const { FalFluxService } = await import('@/services/fal-flux.service');
                const edited = await new FalFluxService().editImage(repairBase, decision.editPrompt, { aspectRatio: effectiveAspect as any });
                if (edited && !edited.startsWith('data:')) {
                  await persistStoryboard(projectId, shotNumber, edited, decision.editPrompt,
                    traceReferences(projectId,[repair.baseImageUrl],[['repair',repair.baseImageUrl,shotNumber]]));
                  send('complete', { shotNumber, imageUrl: edited, prompt: decision.editPrompt, mode: 'edit' });
                  controller.close();
                  return;
                }
                send('status', { message: '局部重绘返回空 — 回落整张重生' });
              } catch (e) {
                send('status', { message: `局部重绘失败(${e instanceof Error ? e.message.slice(0, 80) : e})— 回落整张重生` });
              }
            }
          }

          // 走 orchestrator 的 generateImage (private), 用 hack 暴露
          const imageUrl = await (orchestrator as any).generateImage(finalPrompt, {
            aspectRatio: effectiveAspect,
            label: `Shot ${shotNumber} (manual regen${referenceImageUrl ? ' + userRef' : ''}${effectiveSketchUrl && sketchLock ? ' + sketchLock' : ''})`,
            cref: refs.cref,
            ...(refs.cw ? { cw: refs.cw } : {}),
            sref: effectiveSref,
            referenceImages: refImages.length > 0 ? refImages : undefined,
            ...prepared,
            ...(requestedGlyph ? { requestedGlyph, onScreenText: wording } : {}),
            sketchUrl: sketchLock === true ? effectiveSketchUrl : undefined, // v12.135 generateImage 消费
            sketchLock: sketchLock === true ? true : undefined,
            sketchMeta: sketchMeta && typeof sketchMeta === 'object' ? sketchMeta : undefined,
          });

          if (!imageUrl || imageUrl.startsWith('data:')) {
            // v12.371:原文案是「请稍后再试」——**对多数真实原因都是错的建议**:
            // 额度耗尽、prompt 被判敏感、网关分组受限,重试同样的东西都不会成功。
            // 而原因**早就写进 api_usage_events 了**,只是没人交回给用户。
            const { recentImageFailure } = await import('@/lib/recent-failure');
            const hint = await recentImageFailure();
            send('error', {
              message: hint?.advice
                ? `图像生成失败(${hint.provider}):${hint.advice}`
                : hint?.raw
                  ? `所有图像引擎都失败了 —— 最近一次上游报错(${hint.provider}):${hint.raw}`
                  : '所有图像引擎都失败了(返回 mock 或空),且未取到上游报错;请查看服务日志',
              ...(hint ? { upstream: hint.raw, provider: hint.provider } : {}),
            });
            controller.close();
            return;
          }

          const layout = sketchLock === true ? effectiveSketchUrl : undefined;
          await persistStoryboard(projectId, shotNumber, imageUrl, finalPrompt,
            traceReferences(projectId,[...refImages,layout],[
              ['upload',referenceImageUrl], ['cast',[refs.cref,...refs.extras]],
              ['library',ctx.lockedCharacters?.map(c=>c.imageUrl)], ['layout',layout],
              ['style',useStyleBible !== false ? ctx.styleAnchorUrl : undefined],
            ]), requestedGlyph ? wording : undefined);
          send('complete', { shotNumber, imageUrl, prompt: finalPrompt });
          controller.close();
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error('[regen-sb] failed:', msg);
          send('error', { message: msg.slice(0, 200) });
          controller.close();
        }
      }),
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
      },
    });
  });
}
