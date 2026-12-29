/**
 * POST /api/series/[id]/generate (阶段二十六 · v12.18.0) —— 逐集自动批量生成。
 *
 * 用 runPool(有界并发)驱动整季生成:每集走既有单集管线 `runCreatePipeline`(premise 作创意,
 * 继承锚点的画风/锁脸/主角参考 → 跨集一致)。后台 fire-and-forget(持久 Node server 下存活),
 * 立即返回 started 数;前端轮询 `GET /api/series/[id]` 看各集 draft→active→completed。
 *
 * 安全:登录 + 只动本人名下该系列的集。body.force=true 可重生已出的集。
 * 并发由 SERIES_CONCURRENCY 调(默认 1,逐集串行 —— 整片生成很重,避免轰炸上游/超预算)。
 */
import { batchOffer } from '@/lib/series-batch-offer';
import { planSeriesBatch } from '@/lib/series-batch-plan';
import { randomUUID } from 'node:crypto';
import { readPilot, pilotTarget, claimSeriesSelection, SeriesConflict } from '@/lib/repos/series-pilot';
import { withBudgetHold, type BudgetHold } from '@/lib/budget-hold';
import { NextResponse } from 'next/server';
import { getUserFromRequest } from '../../../auth/lib';
import { listSeriesEpisodesFull, listSeriesLanguages, setEpisodeStatus } from '@/lib/repos/series-repo';
import { parseStoredLanguage } from '@/lib/project-language';
import { runSeriesEpisodeOnce } from '@/lib/series-episode-run';
import { selectGeneratableEpisodes } from '@/lib/series';
import { reviewedRecap } from '@/lib/recap-sources';
import { buildSeriesRecap, buildRecapDirective } from '@/lib/series-recap';
import { runPool } from '@/lib/season-orchestrator';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function parseArr(raw: string | null | undefined): any[] { try { const v = raw ? JSON.parse(raw) : []; return Array.isArray(v) ? v : []; } catch { return []; } }

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withBudgetHold(hold => postWithBudget(request, { params }, hold));
}

async function postWithBudget(request: Request, { params }: { params: Promise<{ id: string }> }, hold: BudgetHold) {
  const { id } = await params;
  const payload = getUserFromRequest(request);
  if (!payload?.sub) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const userId = payload.sub;

  const raw = await request.text();
  let body: any;
  try { body = JSON.parse(raw || '{}'); } catch { return NextResponse.json({error:'请求格式有误。'}, {status:400}); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({error:'请求格式有误。'}, {status:400});
  if ('recover' in body || 'resumeSeriesEpisode' in body) return NextResponse.json({error:'恢复请求必须包含所选集的预算预览。'},{status:400});
  const force = body?.force === true;

  const all = await listSeriesEpisodesFull(id, userId);
  if (all.length === 0) return NextResponse.json({ error: '系列无剧集(或非本人)' }, { status: 404 });
  const state = await readPilot(id,userId,all);
  const blocked = () => NextResponse.json({ code:'pilot_review',error:'请先核对试制集。审核通过前不能启动整季生成或强制重做。' },{status:409});
  const trial = 'pilot' in body;
  const candidate = pilotTarget(all,state);
  if (trial && (force || !candidate || body.pilot !== candidate.id || (body.previous ?? null) !== (state?.attempt ?? null))) return blocked();
  if (!trial && (('previous' in body) || (state && state.phase !== 'approved'))) return blocked();
  const pilot = trial ? {attempt:randomUUID(),previous:state?.attempt??null} : null;
  const offer = batchOffer(all);
  const plan = 'batch' in body ? planSeriesBatch(all,offer,body.batch,force) : null;
  if ('batch' in body && (!plan || pilot)) return NextResponse.json({error:'剧集、估价或并发设置已变化，请重新预览。'},{status:409});
  if (plan && !plan.selected.length) return NextResponse.json({error:'本次预估上限不足以启动一集。'},{status:402});
  const targets = plan ? plan.selected : pilot && candidate ? [candidate] : selectGeneratableEpisodes(all, { force });
  const recovering = !!(plan && body.batch.recover);
  const summary = plan ? {deferred:plan.deferred.map(ep=>ep.id),estimateCents:plan.estimateCents,concurrency:plan.parallel} : {};
  if (targets.length === 0) {
    return NextResponse.json({ ok: true, started: 0, message: '没有待生成的剧集(都已生成或正在生成)' });
  }

  // Check all reviewed episodes before any budget hold, status change or queue write.
  const reviewed = new Map<string, string>();
  for (const ep of targets) {
    if (ep.recap_review == null) continue;
    const value = reviewedRecap(all, ep);
    if (value === null) return NextResponse.json({
      code: 'recap_outdated', error: '第 ' + ep.episode_number + ' 集前情来源已变，请在前情提要审核中重新确认。'
    }, { status: 409 });
    reviewed.set(ep.id, value);
  }

  // v12.165:整季统一制作语言(俄/日/韩等)—— 透传每集 CreatePipelineInput → Writer 铁律 + TTS 配音语种。
  // 注意复用上面已读的 body(Request body 只能读一次,二次 .json() 恒拿 {})。
  const language = typeof body?.language === 'string' && body.language !== 'auto' ? body.language : undefined;
  // issue #2:请求里的 language 是系列页带来的「浏览器默认制作语言」(那一页没有语言选择,见 lib/system-language),
  // 不是针对这个系列选的。所以它排在系列自己记着的语言后面:
  //   每集自己记着的(不传,创建管线从项目行取)> 本系列里记着的(集号最小的那一集,通常是锚点集)> 请求带来的默认语言。
  // 修前只有最后一项 —— 第 1 集选俄语做完,换一台浏览器(默认语言是「自动」或别的)点整季生成,后面几集就不是俄语了。
  const storedLanguages = await listSeriesLanguages(id, userId);
  const seriesLanguage = all.map((e) => parseStoredLanguage(storedLanguages.get(e.id))).find(Boolean) ?? undefined;

  // v12.23.0(评审):预算护栏 —— 整片生成很重,批量更要拦,否则 force 反复重生会无上限超支。
  // 每集粗估 ¥6(图+视频+音),与单集管线同源预算控制。
  const { assertBudget } = await import('@/lib/budget-enforce');
  const { pipelineCostForBudget } = await import('@/lib/mock-cost'); // v13.6:零 key 演示(无可用真引擎)估 0,其余照常估价
  const b = await assertBudget({ userId, pendingCostCny: pilot ? pipelineCostForBudget({videoShots:0}) : plan ? plan.estimateCents/100 : targets.length * pipelineCostForBudget({}), hold: process.env.PIPELINE_QUEUE === '1' ? undefined : hold });
  if (!b.allow) return NextResponse.json({ error: b.guard.message, code: 'budget_exceeded', guard: b.guard }, { status: 402 });

  // 每集 → CreatePipelineInput(premise 作创意 + 继承锚点一致性资产)
  const inputFor = (ep: typeof targets[number]) => {
    // v12.244:多集连续 —— 给本集 Writer 注入前几集前情提要(取自全部集 all 的前序 description,
    // 无先后依赖),让剧本真正承接而非各集独立成篇。第 1 集无前情 → directive 为空 → 零影响。
    const recap = reviewed.get(ep.id) ?? buildSeriesRecap(all, ep.episode_number);
    const directive = buildRecapDirective(recap);
    const ownIdea = (ep.description || ep.title || '').slice(0, 2000);
    return {
    idea: directive ? `${directive}${ownIdea}` : ownIdea,
    seriesRecap: recap || undefined, // 也单独透传,供管线/展示需要时用
    ...(pilot && {pilotAttempt:pilot.attempt}),
    ...(recovering && {resumeSeriesEpisode:true}),
    actorId: userId,
    projectId: ep.id,
    aspect: ep.aspect || '16:9',
    style: ep.style_id || undefined,
    primaryCharacterRef: ep.primary_character_ref || undefined,
    lockedCharacters: parseArr(ep.locked_characters),
    enableGates: false,
    language: parseStoredLanguage(storedLanguages.get(ep.id)) ? undefined : (seriesLanguage ?? language), // v12.165:整季统一制作语言;issue #2:优先级见上
    };
  };

  // 先标 active —— 前端轮询立即看到「生成中」,并防重复触发
  try { await claimSeriesSelection(id,userId,all,targets,pilot,recovering); }
  catch(e) {
    if(e instanceof SeriesConflict) return NextResponse.json({error:'剧集已变化，请刷新核对。'},{status:409});
    throw e;
  }

  // ── v12.19.0 持久任务队列(抗重启)──────────────────────────────────────────
  // PIPELINE_QUEUE=1:每集入 pipeline_jobs(与单集创作同一队列 + worker),进程重启由
  // recoverOrphanJobs 把在途 running 重入队续跑;失败按 attempts 重试。pipeline 收尾自标 completed。
  if (process.env.PIPELINE_QUEUE === '1') {
    const { enqueuePipelineJob } = await import('@/lib/repos/pipeline-job-repo');
    const { ensurePipelineWorker } = await import('@/lib/pipeline-worker');
    const queued: typeof targets = [];
    for (const ep of targets) {
      try {
        await enqueuePipelineJob({ type: 'create', projectId: ep.id, userId, payload: inputFor(ep) });
        queued.push(ep);
      } catch (e) {
        // v12.23.0(评审):入队失败立即回退 draft,否则该集永远卡 active(无 job 可被 worker/孤儿扫描救)
        console.error(`[Series ${id}] 第 ${ep.episode_number} 集入队失败,回退 draft:`, e instanceof Error ? e.message : e);
        await setEpisodeStatus(ep.id, recovering ? 'failed' : 'draft').catch(() => {});
      }
    }
    ensurePipelineWorker();
    return NextResponse.json({
      ok: true, started: queued.length, mode: 'queue', ...summary,
      failedToQueue: targets.filter(ep=>!queued.includes(ep)).map(ep=>ep.id),
      episodes: queued.map((t) => ({ id: t.id, episodeNumber: t.episode_number, title: t.title })),
    });
  }

  // ── 兜底:进程内 runPool(无队列;fire-and-forget,重启会丢在途)──────────────
  const concurrency = plan?.parallel ?? offer.parallel;
  void hold.run(async () => {
    const { runCreatePipeline } = await import('@/lib/create-pipeline');
    const report = await runPool(
      targets,
      async (ep) => {
        // v12.455:以前传空回调、返回就标 completed —— 流水线「发 error 后正常返回」的失败
        // (节奏门禁拦下、剧本没出、一条片都没出)全被写成 completed。判据收在 lib/series-episode-run。
        try {
          return await runSeriesEpisodeOnce(ep.id, inputFor(ep), {
            runCreatePipeline: recovering ? (input,emit)=>runCreatePipeline(input,emit,{resume:true}) : runCreatePipeline,
            setEpisodeStatus: recovering ? (project,status)=>setEpisodeStatus(project,status==='draft'?'failed':status) : setEpisodeStatus,
          });
        } catch (e) {
          console.error(`[Series ${id}] 第 ${ep.episode_number} 集生成失败:`, e instanceof Error ? e.message : e);
          throw e;
        }
      },
      {
        concurrency,
        continueOnError: true,
        onSettle: (r) => console.log(`[Series ${id}] 结算 #${r.index} ok=${r.ok}${r.error ? ' err=' + r.error.slice(0, 80) : ''}`),
      },
    );
    console.log(`[Series ${id}] 批量生成完成:成功 ${report.ok}/${report.total}`);
  }).catch((e) => console.error(`[Series ${id}] 批量生成顶层异常:`, e));

  return NextResponse.json({
    ok: true, started: targets.length, mode: 'inline', ...summary, concurrency,
    episodes: targets.map((t) => ({ id: t.id, episodeNumber: t.episode_number, title: t.title })),
  });
}
