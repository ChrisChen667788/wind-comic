import { intentNames, lockedIntent, scriptBudget } from '@/lib/script-intent';
import { reviewedScript } from '@/lib/script-intent-server';
import { checkBrief } from '@/lib/creative-brief-guard';
import { withBudgetHold, type BudgetHold } from '@/lib/budget-hold';
import { NextRequest } from 'next/server';
import { nanoid } from 'nanoid';
import { readCreationRequirements } from '@/lib/creation-requirements';
import { runCreatePipeline, activeOrchestrators, type CreatePipelineInput } from '@/lib/create-pipeline';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// v10.4.1: 流水线本体移至 lib/create-pipeline(可被请求内联或队列 worker 调用)。
// gate / rerun / regenerate 路由仍从本模块 import 注册表 → re-export 保持路径不变。
export { activeOrchestrators };

export async function POST(request: NextRequest) {
  return withBudgetHold(hold => postWithBudget(request, hold));
}

async function postWithBudget(request: NextRequest, hold: BudgetHold) {
  const { idea: rawIdea, scriptIntent, creativeBrief, videoProvider, videoPreflight, style, duration, aspect, projectId: clientProjectId, isPreset, enableGates, templateId, primaryCharacterRef, lockedCharacters, cameraDefault, previewSeedImage, references, editStyle, language, sketchLock, pacingGate, pacingOverride } = await request.json();

  if (typeof rawIdea !== 'string' || !rawIdea.trim()) {
    return new Response(JSON.stringify({ error: '请提供故事创意' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }

  if (scriptIntent !== undefined && (typeof scriptIntent !== 'string' || !Object.hasOwn(intentNames,scriptIntent))) {
    return Response.json({error:'请选择原稿处理方式。', code:'invalid_script_intent'}, {status:400});
  }
  const locked = lockedIntent(scriptIntent);
  const brief = checkBrief(creativeBrief);
  if (!brief.ok) return Response.json({ error: brief.error, code: 'invalid_brief' }, { status: 400 });

  // v12.4.1: 预算硬上限护栏 —— 主创作链路接入(此前只 preview-shot 接,主管线零拦截)。
  // 放在任何 LLM 调用(下面 normalizeIdea 扩写)之前 → 超限前不发生任何费用(成本红线)。
  // v12.232(对抗复检 CRITICAL 补漏):此前整块裹在 `if (uid)` 里 ——
  // **匿名请求直接跳过预算护栏**,跑完整 8-agent 管线(LLM+图像+视频,单次 ¥3–10)。
  // 「仅对已登录用户生效」这句注释本身就是漏洞说明书。现在:无 uid → 401,不再放行。
  // v12.234:uid 从块级作用域提到函数级 —— 下面入队时要用它填 user_id(见入队处注释)。
  let ownerUserId: string;
  let reviewedVideo: CreatePipelineInput['reviewedVideo'];
  {
    const { getUserFromRequest } = await import('@/app/api/auth/lib');
    const uid = getUserFromRequest(request)?.sub;
    if (!uid) {
      return new Response(JSON.stringify({ error: '创作需要登录', code: 'unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
    }
    // Professional clients send the reviewed public candidate list. Recheck before any paid work.
    // Older clients omit the field and retain the existing per-shot dispatch behavior.
    if (videoPreflight !== undefined) {
      const { videoReadiness } = await import('@/lib/shot-video-runtime');
      const { hasShotSubject, shotSelection } = await import('@/lib/shot-video-capabilities');
      let current: string | null;
      try {
        const subject = hasShotSubject(lockedCharacters, references, primaryCharacterRef);
        const checked = await videoReadiness({ duration, subject, aspect, capture(profile) { reviewedVideo = profile; } });
        current = shotSelection(checked, duration, subject);
      } catch {
        return Response.json({ error: '暂时无法核对视频引擎，请重试。', code: 'video_profile_unavailable' }, { status: 503 });
      }
      if (!current || current !== videoPreflight) {
        return Response.json({ error: '视频引擎或参考条件已变化，请重新核对后再开机。', code: 'video_profile_changed' }, { status: 409 });
      }
    }
    const { assertBudget } = await import('@/lib/budget-enforce');
    // v12.172:动态估算(镜数×引擎秒单价;创建时剧本未出按 8 镜保守)—— 固定 ¥6 对 Kling 20 镜低估 5-10 倍
    // v13.6:零 key 演示(mock 在主路且没有任何可用真引擎)预估就是 0 —— 否则 ¥18.8 估价撞 ¥5 免费档,第一次创作就 402
    const { pipelineCostForBudget } = await import('@/lib/mock-cost');
    const pendingCostCny = locked
      ? pipelineCostForBudget({ videoProvider, ...scriptBudget(rawIdea, scriptIntent, readCreationRequirements(rawIdea, duration).defaultShotSeconds) })
      : pipelineCostForBudget({ videoProvider });
    const b = await assertBudget({ userId: uid, pendingCostCny, hold: process.env.PIPELINE_QUEUE === '1' ? undefined : hold });
    if (!b.allow) {
      return new Response(JSON.stringify({ error: b.guard.message, code: 'budget_exceeded', guard: b.guard }), { status: 402, headers: { 'Content-Type': 'application/json' } });
    }
    ownerUserId = uid;
  }

  // v12.448(对抗复查第三轮挖出,早就存在):projectId 由客户端给,此前从不校验归属 ——
  // 流水线见项目已存在就 UPDATE 并往里写全套素材,任何登录用户填别人的项目号就能覆写别人的项目。
  // 只校验**已存在**的项目:创作页新建时是前端先生成 `proj-<时间戳>` 再传上来,那时项目还不存在,必须放行。
  // 放在一切计费调用(下面的 LLM 扩写)之前。
  if (clientProjectId != null && clientProjectId !== '') {
    const { getProject } = await import('@/lib/repos/project-repo');
    if (await getProject(String(clientProjectId))) {
      const { requireProjectAccess } = await import('@/lib/auth-guard');
      const g = await requireProjectAccess(request as any, String(clientProjectId), 'spend');
      if (!g.ok) return new Response(JSON.stringify({ error: '无权在该项目上创作', code: 'forbidden' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
      const { videoPaused } = await import('@/lib/repos/video-control-repo');
      if (await videoPaused(String(clientProjectId))) {
        return Response.json({ error: '本项目已暂停新视频提交。请先到监看台解除暂停。', code: 'VIDEO_SUBMISSION_PAUSED' }, { status: 409 });
      }
    }
  }

  // v2.18: idea 预处理 — 规则清洗 + (信息不足时) LLM 扩写
  // 这一步在安全闸门之前, 让闸门看到的是已清洗 + 已扩写的版本 (规则更准, 扩写不引入有害词)
  // v10.4.0: MOCK_ENGINES=1 全封闭(hermetic)— 跳过 LLM 扩写,只走规则清洗(零外部调用、确定性)
  const { normalizeIdea } = await import('@/lib/idea-normalizer');
  const normalized = locked || scriptIntent==='adapt' ? {normalized:rawIdea.trim(),didLlmExpand:false,detectedGenres:[],hint:locked?'locked':'adapt'}
    : await normalizeIdea(rawIdea, { ruleOnly: process.env.MOCK_ENGINES === '1' });
  if (normalized.didLlmExpand) {
    console.log(`[create-stream] idea LLM-expanded: "${rawIdea.slice(0, 60)}..." → "${normalized.normalized.slice(0, 60)}..."`);
  }

  // v2.18.1: thin-idea guard — 拒绝几乎肯定会产出占位内容的输入
  //   - < 10 字 → 一票否决 (任何 LLM 也救不动 2-9 字的 idea)
  //   - 10-30 字且没识别出题材 → 拒绝, 让用户补线索
  // (有 genre 信号的 30+ 字 / 30+ 字无 genre 都允许 — 给 LLM 充分发挥)
  const finalIdea = (normalized.normalized || rawIdea).trim();
  const hardTooShort = finalIdea.length < 10;
  const softThin = finalIdea.length < 30 && normalized.detectedGenres.length === 0;
  if (hardTooShort || (!locked && softThin)) {
    const reason = hardTooShort
      ? `创意只有 ${finalIdea.length} 字 — 即使是题材关键词也至少需要 10 字才能构成完整意图`
      : `创意 ${finalIdea.length} 字且没识别出题材线索, 直接生成会得到占位内容`;
    return new Response(
      JSON.stringify({
        error:
          reason + '. 建议补充至少 30 字的具体设定: 主角是谁, 在什么时空, 面对什么冲突. ' +
          '或者点 "🎬 试拍 1 镜" 先看 vibe, 选个故事模板补足设定再开机.',
        category: 'thin-idea',
        normalizedLength: finalIdea.length,
        detectedGenres: normalized.detectedGenres,
        normalizeHint: normalized.hint,
      }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // v2.13.4: 安全闸门 — 拒绝注入 / 越界 / 有害,脱敏 PII,长度 cap
  const { checkAndSanitize } = await import('@/lib/prompt-guardrails');
  const verdict = checkAndSanitize(normalized.normalized || rawIdea, { task: 'creation' });
  if (!verdict.ok) {
    console.warn(`[create-stream] guardrail blocked: ${verdict.category}/${verdict.reason}`);
    return new Response(
      JSON.stringify({
        error: verdict.userMessage,
        category: verdict.category,
        reason: verdict.reason,
      }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    );
  }
  // v2.13.4: 增强模糊创意 → 加专业制作要求
  const { enhanceIdeaForCreation } = await import('@/lib/prompt-templates');
  const { enhancedIdea, hint } = enhanceIdeaForCreation(verdict.sanitized);
  if (verdict.warnings.length > 0) console.log(`[create-stream] sanitize warnings: ${verdict.warnings.join(' | ')}`);
  console.log(`[create-stream] prompt-engineering applied: ${hint} | normalize-hint: ${normalized.hint}`);
  if (locked) {
    if (verdict.sanitized !== rawIdea.trim()) {
      return Response.json({error:'原稿需脱敏或缩短，请先处理，锁定模式不会自动改词。',code:'script_requires_edit'}, {status:400});
    }
    const review=reviewedScript(verdict.sanitized,scriptIntent,undefined,brief.value?.kind==='ad');
    if (review && !review.ok) return Response.json({error:review.reason,code:'script_requires_edit'}, {status:400});
  }
  const idea = locked ? verdict.sanitized : enhancedIdea;

  const projectId = clientProjectId || nanoid();
  const input: CreatePipelineInput = {
    actorId: ownerUserId,
    videoRunId: reviewedVideo?.run ?? nanoid(),
    ...(reviewedVideo && { reviewedVideo }),
    requirements: { ...readCreationRequirements(rawIdea, duration), ...(brief.value && { creativeBrief: brief.value }) },
    ...((locked || scriptIntent==='adapt') && { scriptIntent }),
    idea, projectId, videoProvider, style, aspect, enableGates, templateId,
    primaryCharacterRef, lockedCharacters, cameraDefault, previewSeedImage, references,
    editStyle, // v12.0.4 一句指令调剪辑风格
    language, // v12.134 issue #2:显式选剧本语言('auto'/空 → 自动检测)
    sketchLock: sketchLock === true, // v12.143 全片草图锁(对标阅文分镜面板)
    // v12.455 节奏门禁:pacingGate 只能比服务端 PACING_GATE 更严(lib/pacing-gate.ts 负责收口);
    // pacingOverride 必须是字面 true 才算「确认放行」,防止 'false' 字符串之类被当真值。
    pacingGate: typeof pacingGate === 'string' ? pacingGate : undefined,
    pacingOverride: pacingOverride === true,
  };
  const encoder = new TextEncoder();
  const sseHeaders = { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' };

  // ── v10.4.1 队列路径(PIPELINE_QUEUE=1 灰度):投递任务,SSE 只做「订阅 + 回放」──
  // 客户端断开不再杀流水线;kill -9 重启后 worker 续跑(任务表恢复)。
  if (process.env.PIPELINE_QUEUE === '1') {
    const { enqueuePipelineJob, getJobProgressLog } = await import('@/lib/repos/pipeline-job-repo');
    const { ensurePipelineWorker } = await import('@/lib/pipeline-worker');
    const { subscribe, pipelineChannel } = await import('@/lib/event-bus');
    // v12.234(二轮对抗复检发现的**我自己造的功能回归**):此处此前不传 userId → 任务 user_id=NULL。
    // v12.233 把 listPipelineJobs 改成默认按 user 过滤之后,这些任务对**任何人**都不可见 ——
    // 包括创建者自己。安全收口收对了,但漏了给写侧补上归属,等于把用户的任务列表清空。
    const job = await enqueuePipelineJob({ type: 'create', projectId, userId: ownerUserId, payload: input });
    ensurePipelineWorker();
    const stream = new ReadableStream({
      start(controller) {
        const send = (type: string, data: unknown) => {
          try { controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type, data })}\n\n`)); } catch {}
        };
        let closed = false;
        const close = () => {
          if (closed) return;
          closed = true;
          unsub();
          try { controller.close(); } catch {}
        };
        const unsub = subscribe(pipelineChannel(job.id), (ev) => {
          if (ev.type === '__jobDone') { close(); return; }
          send(ev.type, (ev as { data?: unknown }).data);
        });
        send('jobQueued', { jobId: job.id, projectId });
        // 回放已落库进度(同请求内 enqueue→subscribe 间隔 < worker tick,通常为空;
        // 为未来「断线重连到既有 job」保留 —— 偶发与 live 事件重复对客户端是幂等 set)
        void getJobProgressLog(job.id)
          .then((log) => { for (const ev of log) send(ev.type, ev.data); })
          .catch(() => {});
        request.signal.addEventListener('abort', close);
      },
    });
    return new Response(stream, { headers: sseHeaders });
  }

  // ── 旧路径(默认):请求内联执行,行为与提取前一致 ──
  const stream = new ReadableStream({
    start: (controller) => hold.run(async () => {
      const send = (type: string, data: unknown) => {
        try { controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type, data })}\n\n`)); } catch {}
      };
      await runCreatePipeline(input, send);
      controller.close();
    }),
  });
  return new Response(stream, { headers: sseHeaders });
}
