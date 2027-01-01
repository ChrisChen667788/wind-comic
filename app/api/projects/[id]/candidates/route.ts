/**
 * POST /api/projects/[id]/candidates · 阶段二十九 v12.34.0(九宫格 2/3)
 *
 * 为某镜一次生成 N 个**构图各异**的候选关键帧(九宫格),SSE 逐格回流 → 前端网格实时填充 →
 * 用户挑最优(走 /candidates/pick)→ 选中帧作首帧 seed。把 AI 随机性从「碰运气」变「筛选池」。
 *
 * body: { shotNumber:number, basePrompt:string, count?:4|6|9, aspectRatio?(缺省=项目画幅), useStyleBible?, useCref? }
 * SSE:
 *   data:{type:'status',message}
 *   data:{type:'candidate', candidate:{id,index,variantLabel,imageUrl}}   // 逐格
 *   data:{type:'complete', shotNumber, grid:{cols,rows}, candidates:[...]}
 *   data:{type:'error', message}
 *
 * 鉴权:登录 + 属主守卫;真花钱端点 → assertBudget 预算护栏(每张约 ¥0.3)。
 * 并发复用 v12.32 的 GEN_CONCURRENCY_STORYBOARD(默认 2)。
 */
import { withBudgetHold, type BudgetHold } from '@/lib/budget-hold';
import { traceReferences } from '@/lib/reference-trace-server';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { getDbDriver } from '@/lib/db-driver';
import { createAsset, getLatestStoryboard } from '@/lib/repos/asset-repo';
import { storyboardBaseline } from '@/lib/candidate-baseline';
import {candidateRevision} from '@/lib/candidate-decision';
import { getUserFromRequest } from '../../../auth/lib';
import { assertBudget } from '@/lib/budget-enforce';
import { buildCandidatePrompts, clampCandidateCount, gridDimensions } from '@/lib/candidate-grid';
import { resolveConcurrency } from '@/lib/gen-concurrency';
import { PROJECT_CONTEXT_COLUMNS, parseProjectContext, type ProjectContext } from '@/lib/orchestrator-project-context';
import { castFromProject, loadShotCast, storyboardCrefs } from '@/lib/character-refs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const EST_COST_PER_IMG_CNY = 0.3;

/** 项目上下文(画风、主角图、锁定角色、画幅)+ Style Bible;列与单镜重生、重画分镜同一份。 */
async function getProjectContext(projectId: string): Promise<ProjectContext & { userId: string | null; styleAnchorUrl: string | null }> {
  let ctx: ProjectContext = { lockedCharacters: [] };
  let userId: string | null = null;
  let styleAnchorUrl: string | null = null;
  try {
    const row = await getDbDriver().get(`SELECT user_id, ${PROJECT_CONTEXT_COLUMNS} FROM projects WHERE id = ?`, [projectId]) as any;
    userId = row?.user_id || null;
    ctx = parseProjectContext(row);
    const bibleRow = await getDbDriver().get(
      `SELECT media_urls FROM project_assets WHERE project_id = ? AND type = 'styleBible' ORDER BY created_at DESC LIMIT 1`,
      [projectId],
    ) as { media_urls?: string } | undefined;
    if (bibleRow?.media_urls) {
      try { const arr = JSON.parse(bibleRow.media_urls); if (Array.isArray(arr) && arr[0]) styleAnchorUrl = arr[0]; } catch { /* ignore */ }
    }
  } catch (e) {
    console.warn('[candidates] 无法读取项目上下文。');
  }
  return { ...ctx, userId, styleAnchorUrl };
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withBudgetHold(hold => postWithBudget(request, { params }, hold));
}

async function postWithBudget(request: NextRequest, { params }: { params: Promise<{ id: string }> }, hold: BudgetHold) {
  const { id: projectId } = await params;
  const payload = getUserFromRequest(request);
  if (!payload?.sub) return new Response('Unauthorized', { status: 401 });

  let body: { shotNumber?: number; basePrompt?: string; count?: number; aspectRatio?: string; useStyleBible?: boolean; useCref?: boolean };
  try { body = await request.json(); } catch { return new Response('Invalid JSON', { status: 400 }); }
  const { shotNumber, basePrompt, count, aspectRatio, useStyleBible, useCref } = body || {};
  if (!shotNumber || !Number.isSafeInteger(shotNumber) || shotNumber < 1) return new Response('shotNumber required', { status: 400 });
  if (!basePrompt || typeof basePrompt !== 'string' || basePrompt.trim().length < 5) return new Response('basePrompt too short (min 5)', { status: 400 });
  if (basePrompt.length > 2000) return new Response('basePrompt too long (max 2000)', { status: 400 });

  const ctx = await getProjectContext(projectId);
  if (!ctx.userId || ctx.userId !== payload.sub) return new Response('Forbidden', { status: 403 });

  const n = clampCandidateCount(count);
  // 预算护栏:一次出 N 张图
  const budget = await assertBudget({ userId: payload.sub, pendingCostCny: n * EST_COST_PER_IMG_CNY, hold });
  if (!budget.allow) {
    return new Response(JSON.stringify({ error: '本月预算已达上限,候选生成已拦截', guard: budget.guard }), { status: 402, headers: { 'Content-Type': 'application/json' } });
  }

  const baseline = storyboardBaseline(await getLatestStoryboard(projectId, shotNumber));
  const candidates = buildCandidatePrompts(basePrompt.trim(), { count: n });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start: (controller) => hold.run(async () => {
      const send = (type: string, data: unknown) => {
        try { controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type, data })}\n\n`)); } catch { /* closed */ }
      };
      try {
        send('status', { message: `生成 ${n} 个候选构图(九宫格)…` });

        const { HybridOrchestrator } = await import('@/services/hybrid-orchestrator');
        const orchestrator = new HybridOrchestrator();
        orchestrator.onProgress = (type, data) => { if (type === 'status') send('status', data); };
        if (ctx.styleId) orchestrator.setUserStyle(ctx.styleId);
        if (useStyleBible !== false && ctx.styleAnchorUrl) (orchestrator as unknown as { styleAnchorImageUrl?: string }).styleAnchorImageUrl = ctx.styleAnchorUrl;
        // 这一镜出场的是谁,就用谁的参考图(原来不管画的是谁都用主角那一张)
        const { names, ...known } = await loadShotCast(projectId, shotNumber);
        const refs = useCref !== false
          ? storyboardCrefs(names, castFromProject(ctx, known))
          : { extras: [] };
        // v12.467:没传画幅时用项目画幅(此前缺省 16:9)
        const effectiveAspect: string = aspectRatio || ctx.aspect || '16:9';
        orchestrator.setAspect(effectiveAspect);
        const { optimizeMidjourneyPrompt } = await import('@/lib/prompt-filter');
        const { withColorSpace } = await import('@/lib/project-format-store'); // v12.466 项目色彩空间

        const refImages: string[] = [];
        if (useStyleBible !== false && ctx.styleAnchorUrl) refImages.push(ctx.styleAnchorUrl);
        for (const u of [refs.cref, ...refs.extras]) if (u && !refImages.includes(u)) refImages.push(u);

        const setId = 'cand-' + randomUUID();
        const referenceTrace = traceReferences(projectId,refImages,[
          ['cast',[refs.cref,...refs.extras]], ['library',ctx.lockedCharacters?.map(c=>c.imageUrl)],
          ['style',useStyleBible !== false ? ctx.styleAnchorUrl : undefined],
        ]);
        const settings = {
          aspectRatio: effectiveAspect, count:n, estimatedUnitCny: EST_COST_PER_IMG_CNY,
          referenceCount:refImages.length, styleReference:!!(useStyleBible !== false && ctx.styleAnchorUrl),
        };
        const done: Array<{ id: string; index: number; variantLabel: string; prompt: string; imageUrl: string }> = [];

        // 有界并发(复用 v12.32 GEN_CONCURRENCY_STORYBOARD,默认 2),逐格出图即推送
        const concurrency = resolveConcurrency('storyboard', n);
        let next = 0;
        const worker = async () => {
          while (next < candidates.length) {
            const cand = candidates[next++];
            try {
              const finalPrompt = optimizeMidjourneyPrompt(await withColorSpace(projectId, cand.prompt));
              const imageUrl = await (orchestrator as unknown as {
                generateImage: (p: string, o: Record<string, unknown>) => Promise<string>;
              }).generateImage(finalPrompt, {
                aspectRatio: effectiveAspect,
                label: `Shot ${shotNumber} 候选 ${cand.id}(${cand.variantLabel})`,
                cref: refs.cref,
                ...(refs.cw ? { cw: refs.cw } : {}),
                sref: useStyleBible !== false ? ctx.styleAnchorUrl : undefined,
                referenceImages: refImages.length > 0 ? refImages : undefined,
              });
              if (imageUrl && !imageUrl.startsWith('data:')) {
                done.push({ id: cand.id, index: cand.index, variantLabel: cand.variantLabel, prompt: finalPrompt, imageUrl });
                send('candidate', { candidate: { id: cand.id, index: cand.index, variantLabel: cand.variantLabel, imageUrl } });
              } else {
                send('candidate', { candidate: { id: cand.id, index: cand.index, variantLabel: cand.variantLabel, error: 'engine returned empty/mock' } });
              }
            } catch (e) {
              send('candidate', { candidate: { id: cand.id, index: cand.index, variantLabel: cand.variantLabel, error: '生成失败' } });
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(concurrency, candidates.length) }, worker));

        if (done.length === 0) { send('error', { message: '所有候选都生成失败,请稍后再试' }); controller.close(); return; }

        // 候选集落库(供 /pick 服务端权威校验 + 取图)
        let revision:string;
        try {
          const saved=await createAsset({
            id: setId,
            projectId, type: 'candidate_set', name: `Shot ${shotNumber} 候选集(${done.length})`,
            mediaUrls: done.map((d) => d.imageUrl),
            data: { shotNumber, settings, storyboardBaseline: baseline, candidates: done, referenceTrace },
            shotNumber,
          });
          revision=candidateRevision(saved,await getLatestStoryboard(projectId,shotNumber));
        } catch {
          send('error', {message:'候选集没有保存成功，当前图片仅供查看。请检查存储，重新生成会再次计费。'});
          controller.close();
          return;
        }

        const ordered = done.sort((a, b) => a.index - b.index);
        send('complete', { shotNumber, setId, revision, settings, grid: gridDimensions(n), candidates: ordered });
        controller.close();
      } catch (e) {
        send('error', { message: '候选生成过程已中断，请核对任务记录。' });
        controller.close();
      }
    }),
  });

  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'Connection': 'keep-alive' } });
}
