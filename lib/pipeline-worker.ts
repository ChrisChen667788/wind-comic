/**
 * lib/pipeline-worker (v10.4.1) — 进程内流水线 worker(globalThis 单例)。
 *
 * tick 循环认领 pipeline_jobs 里的 queued 任务,在 HTTP 请求之外执行
 * runCreatePipeline:客户端断开不再杀流水线;kill -9 重启后开机恢复
 * (running → queued)续跑。emit 三路分发:事件总线(SSE 实时)+
 * progress_log(回放)+ step 标记(任务表,v10.4.2 幂等续跑消费)。
 *
 * 取舍:单进程、并发 2(剪辑段 ffmpeg 可达分钟级,单并发会饿死后续任务)
 * — 与 event-bus 同款单实例假设;多实例部署待阶段十八 A 的 Redis 适配(v10.4.5)。
 * 仅 PIPELINE_QUEUE=1 时由 instrumentation / create-stream 路由唤起。
 */
import { withWorkerLease } from './worker-lease';
import { withBudgetHold, type BudgetHold } from './budget-hold';
import { runCreatePipeline, type CreatePipelineInput } from './create-pipeline';
import {
  claimNextJob,
  mayRunJob,
  parkVideoJob,
  heartbeatJob,
  setJobStep,
  appendJobProgress,
  completeJob,
  failJob,
} from './repos/pipeline-job-repo';
import { emitPipeline, pipelineChannel } from './event-bus';

export { pipelineChannel };

const TICK_MS = 1500;
const HEARTBEAT_MS = 15_000;
// 并发 2:剪辑段(ffmpeg 成片合成)单 job 可达 1-2 分钟,单并发会让后续任务排队
// 到「客户端以为没反应」;2 路在本地 dev / 单机部署是安全的(媒体生成本身有限流)。
const MAX_ACTIVE = 2;

// 高频/纯瞬时事件不入回放日志(逐句 agentTalk、心跳、进度百分比……):
// progress_log 是读改写整个 JSON,逐事件落这些会把落库拖成 O(n²);
// 它们对重连回放也无价值 —— 回放需要的是「状态承载」事件(plan/script/storyboards/…)。
const SKIP_PERSIST = new Set(['agentTalk', 'heartbeat', 'mjProgress', 'videoProgress', 'agents', 'retakeProgress', 'pullSheetProgress']);

const g = globalThis as unknown as { __qfmjPipelineWorker?: { timer: ReturnType<typeof setInterval> } };

let active = 0;

/**
 * v12.227:tick 防重入。
 *
 * 病根:下面 tick() 的 `active++` 发生在 `await claimNextJob()` **之后**。
 * SQLite 驱动全是 `Promise.resolve` 包同步调用,await 只让出 microtask,setInterval 的下一个
 * macrotask 插不进来,所以单机看不出问题;但 **Postgres 驱动的 claimNextJob 是真网络 I/O(几十毫秒)**,
 * 前一次 tick 还卡在 await 时,下一次 tick 已经开跑 —— 两次都读到 active=0 < MAX_ACTIVE,
 * 各自认领一个 job 后才 active++,并发数被顶到 3~4,`MAX_ACTIVE=2` 形同虚设。
 * (注:CAS 保证同一 job 不会被双认领,这里坏的是**并发上限**,不是任务正确性。)
 */
let ticking = false;

// v12.21.0:终态失败回写 —— create 类任务耗尽重试仍失败 → 把项目标 'failed'
// (否则多集批量里失败的集会永远停在 'active';单集创作同样受益)。仅 state='failed' 才回写。
async function markProjectFailedIfTerminal(job: { type: string; projectId: string }, state: string): Promise<void> {
  if (state !== 'failed' || job.type !== 'create' || !job.projectId) return;
  try {
    const { updateProjectById } = await import('./repos/project-repo');
    await updateProjectById(job.projectId, { status: 'failed' });
    console.log(`[PipelineWorker] project ${job.projectId} → status=failed(终态失败)`);
  } catch (e) {
    console.warn('[PipelineWorker] 回写 failed 状态失败:', e);
  }
}

// v11.0.1: 周期孤儿扫描间隔 —— 心跳超时(90s)的 running 重新入队。
// 多副本安全(行级互斥);单机快速重启后本进程的孤儿也由此路径在 ~90s 内复活。
const ORPHAN_SWEEP_MS = 30_000;
let lastOrphanSweep = 0;

async function runJob(job: NonNullable<Awaited<ReturnType<typeof claimNextJob>>>): Promise<void> {
  return withWorkerLease(job, () => withBudgetHold(hold => runJobWithBudget(job, hold)));
}

async function runJobWithBudget(job: NonNullable<Awaited<ReturnType<typeof claimNextJob>>>, hold: BudgetHold): Promise<void> {
  console.log(`[PipelineWorker] claim ${job.id} (project=${job.projectId}, attempt=${job.attempts})`);
  let superseded = false;
  const hb = setInterval(() => {
    void heartbeatJob(job.id, job.attempts).then(owned => { if (!owned) superseded = true; }).catch(() => {});
  }, HEARTBEAT_MS);
  (hb as { unref?: () => void }).unref?.();

  // emit 必须同步快返回(流水线不等待);落库走 promise 链保证事件顺序
  let appendChain: Promise<void> = Promise.resolve();
  // v10.4.2: 流水线内部致命错误是「发 error 事件后正常返回」(SSE 语义,不抛)——
  // worker 据此判失败,否则空跑/早退任务会被误标 done,死信重投就形同虚设。
  let fatalError = '';
  // v12.455:流水线声明「这是终态、重试同一输入没用」(terminal === true,如节奏门禁拦下)→ 直接终态。
  // 刻意不看 retryable:那个字段的语义是「能否只重试这一步」(见 lib/pipeline-error.ts 头注释),
  // 欠费/限流/无 key 等早就带 retryable:false,拿它判终态会顺手改掉那些错误的重试行为。
  let fatalTerminal = false;
  let videoPaused = false;
  const emit = (type: string, data: unknown) => {
    if (superseded) return;
    emitPipeline(job.id, type, data);
    if (type === 'error') {
      if ((data as { code?: unknown })?.code === 'VIDEO_SUBMISSION_PAUSED') videoPaused = true;
      if ((data as { terminal?: unknown })?.terminal === true) fatalTerminal = true;
      fatalError = String((data as { message?: unknown })?.message ?? 'pipeline error');
    }
    if (type === 'step' && data && typeof (data as { step?: unknown }).step === 'string') {
      void setJobStep(job.id, (data as { step: string }).step, job.attempts).catch(() => {});
    }
    if (SKIP_PERSIST.has(type)) return;
    appendChain = appendChain
      .then(() => appendJobProgress(job.id, { type, data }, job.attempts))
      .catch(() => {});
  };

  try {
    if (!(await mayRunJob(job))) {
      // A revoked or downgraded job must not change the project or consume credit.
      await failJob(job.id,'JOB_OWNER_REQUIRED',{terminal:true,attempt:job.attempts});
      return;
    }
    if (job.type === 'voice-retake') {
      // v10.6.4: 重录队列 —— 按 type 派发;重试 = 重跑(单句 TTS 幂等成本低,失败句留面板可单录)
      const { runVoiceRetakeJob } = await import('./voice-retake');
      await runVoiceRetakeJob(job.payload as any, emit);
    } else if (job.type === 'pull-sheet') {
      // v11.1.1: 外部视频拆条 + 拉片(切分确定性,Vision 失败逐镜降级 → 重试 = 重跑)
      const { runPullSheetJob } = await import('./pull-sheet-job');
      await runPullSheetJob(job.payload as any, emit);
    } else {
      // v12.207:预算护栏 —— 队列消费 create 任务前拦(此前 worker 完全绕过 assertBudget,
      // 批量入队反复重生可无上限烧钱)。续跑复核已入账金额，不重复预估整片。
      if (job.userId) {
        const { assertBudget } = await import('./budget-enforce');
        const { pipelineCostForBudget } = await import('./mock-cost'); // v13.6:与 create-stream 同一判据
        const { scriptBudget } = await import('./script-intent');
        const spec = job.payload as CreatePipelineInput;
        const pendingCostCny = job.attempts <= 1 || !job.step ? pipelineCostForBudget({
          videoProvider: job.payload?.videoProvider,
          ...(spec?.pilotAttempt && { videoShots: 0 }),
          ...scriptBudget(spec?.idea, spec?.scriptIntent, spec?.requirements?.defaultShotSeconds),
        }) : 0;
        const b = await assertBudget({ userId: job.userId, pendingCostCny, hold });
        if (!b.allow) {
          fatalTerminal = true;
          throw new Error(`预算超限,任务拦截:${b.guard.message}`);
        }
      }
      // v10.4.2: attempt>1 = 续跑 —— 断点装载,已有产物阶段跳过(不重复生成/计费)
      await runCreatePipeline({ ...(job.payload as CreatePipelineInput), actorId: job.userId || undefined }, emit, { resume: job.attempts > 1 || job.payload?.resumeSeriesEpisode === true });
    }
    await appendChain; // 进度全部落库后再标完成
    if (videoPaused && job.type === 'create') {
      superseded = !(await parkVideoJob(job.id, job.attempts));
      return;
    }
    if (fatalError) {
      const state = await failJob(job.id, fatalError, { terminal: fatalTerminal, attempt: job.attempts });
      if (state === 'superseded') { superseded = true; return; }
      await markProjectFailedIfTerminal(job, state);
      console.error(`[PipelineWorker] ${state === 'queued' ? 'retrying' : 'FAILED'} ${job.id} (pipeline error): ${fatalError.slice(0, 120)}`);
    } else {
      if (!(await completeJob(job.id, job.attempts))) { superseded = true; return; }
      console.log(`[PipelineWorker] done ${job.id}`);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const state = await failJob(job.id, msg, { terminal: fatalTerminal, attempt: job.attempts });
    if (state === 'superseded') { superseded = true; return; }
    await markProjectFailedIfTerminal(job, state);
    emitPipeline(job.id, 'error', { message: `流水线执行失败:${msg.slice(0, 200)}`, retrying: state === 'queued' });
    console.error(`[PipelineWorker] ${state === 'queued' ? 'retrying' : 'FAILED'} ${job.id}:`, msg);
  } finally {
    clearInterval(hb);
    if (!superseded) emitPipeline(job.id, '__jobDone', {});
  }
}

async function tick(): Promise<void> {
  // v12.227:防重入 —— 上一轮还在 await(Postgres 下是真网络 I/O)时直接跳过本轮,
  // 否则两轮都读到 active=0 会把并发顶过 MAX_ACTIVE。SQLite 单机下本就不会重入,
  // 该分支永不触发,行为零变化。
  if (ticking) return;
  ticking = true;
  try {
    if (Date.now() - lastOrphanSweep >= ORPHAN_SWEEP_MS) {
      lastOrphanSweep = Date.now();
      try {
        const { recoverOrphanJobs } = await import('./repos/pipeline-job-repo');
        const { requeued, expired } = await recoverOrphanJobs();
        if (requeued || expired) console.log(`[PipelineWorker] orphan sweep: ${requeued} requeued, ${expired} expired`);
      } catch { /* driver 未就绪 — 下个周期再试 */ }
    }
    while (active < MAX_ACTIVE) {
      const job = await claimNextJob();
      if (!job) return;
      active++;
      void runJob(job)
        .catch((e) => console.error('[PipelineWorker] runJob error:', e))
        .finally(() => { active--; });
    }
  } finally {
    ticking = false;
  }
}

/** 幂等启动 worker(开机先恢复孤儿任务)。HMR / 多次 import 下保持单例。 */
export function ensurePipelineWorker(): void {
  if (g.__qfmjPipelineWorker) return;
  const timer = setInterval(() => { void tick().catch((e) => console.error('[PipelineWorker] tick error:', e)); }, TICK_MS);
  (timer as { unref?: () => void }).unref?.();
  g.__qfmjPipelineWorker = { timer };
  void (async () => {
    try {
      const { recoverOrphanJobs } = await import('./repos/pipeline-job-repo');
      const { requeued, expired } = await recoverOrphanJobs();
      if (requeued || expired) {
        console.log(`[PipelineWorker] boot recovery (heartbeat-based): ${requeued} requeued, ${expired} expired`);
      }
    } catch (e) {
      console.warn('[PipelineWorker] boot recovery failed:', e);
    }
  })();
  console.log(`[PipelineWorker] started (tick=1.5s, concurrency=${MAX_ACTIVE})`);
}
