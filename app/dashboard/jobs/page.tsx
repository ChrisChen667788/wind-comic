'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

/**
 * /dashboard/jobs (v10.4.2) — 流水线任务队列(进度 / 死信可见,失败任务一键重投)。
 *
 * 队列模式(PIPELINE_QUEUE=1)下 create-stream 改投递执行;本页轮询任务表:
 *   queued/running 看进度阶段，failed 仅展示服务端审核过的提示及可用操作。
 *   重投保留 attempts → worker 走断点续跑(已有产物阶段跳过,不重复生成/计费)。
 */
import { initialProgress, queueProgress } from '@/lib/queue-progress';
import { QueueAnnouncer } from '@/components/dashboard/queue-announcer';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { BatchRecovery } from './batch-recovery';
import { JobInbox } from './job-inbox';
import { ArrowsClockwise as RefreshCw, Queue as QueueIcon, CircleNotch as Loader2 } from '@phosphor-icons/react';
import type { Recovery } from '@/lib/job-recovery';
import { getToken } from '@/lib/auth';

interface JobItem {
  id: string;
  type: string;
  projectId: string;
  state: 'queued' | 'running' | 'done' | 'failed';
  step: string;
  attempts: number;
  lastError: string;
  queueReason?: string;
  recovery?: Recovery;
  createdAt: string;
  updatedAt: string;
  ideaPreview: string;
}

const STATE_META: Record<JobItem['state'], { label: string; cls: string }> = {
  queued: { label: '排队中', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  running: { label: '执行中', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  done: { label: '已完成', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  failed: { label: '执行失败', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
};

const STEP_LABEL: Record<string, string> = {
  director: '导演分析', styleBible: '画风锚点', writer: '剧本', design: '角色/场景',
  storyboardPlan: '分镜规划', storyboardRender: '分镜渲染', video: '镜头视频', 'video-paused': '视频暂停中，可到项目监看台恢复',
  'video-review': '进程中断，须先人工核对视频订单',
  editor: '剪辑合成', review: '制片审核', finalize: '收尾',
};

function authHeaders(): Record<string, string> {
  const t = getToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

export default function JobsPage() {
  const uiText = useWorkbenchText();
  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [workerActive, setWorkerActive] = useState(true);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState('');
  const [retrying, setRetrying] = useState<string | null>(null);

  const [progress, announce]=useState(initialProgress);
  const active=useRef<AbortController|null>(null);
  const forgetJobs = useCallback(() => {
    const request = active.current;
    active.current = null;
    request?.abort();
    setJobs([]);
    setLoading(false);
    announce(prev => queueProgress(prev, null, STEP_LABEL));
  }, []);

  const refresh = useCallback(async () => {
    active.current?.abort();
    const request=new AbortController();
    active.current=request;
    const timeout=setTimeout(()=>request.abort(),20000);
    try {
      const res = await fetch('/api/pipeline-jobs', { headers: authHeaders(), signal: request.signal, cache: 'no-store' });
      if(!res.ok)throw new Error();
      const data=await res.json();
      if(active.current!==request)return;
      if(request.signal.aborted||!Array.isArray(data?.jobs)||
         data.jobs.some((j:any)=>!j||typeof j.id!=='string'||!Object.hasOwn(STATE_META,j.state)))throw new Error();
      setJobs(data.jobs);
      setWorkerActive(!!data.workerActive);
      announce(prev=>queueProgress(prev,data.jobs,STEP_LABEL));
    } catch {
      if(active.current!==request)return;
      setJobs([]);
      setWorkerActive(true);
      announce(prev=>queueProgress(prev,null,STEP_LABEL));
    } finally {
      clearTimeout(timeout);
      if(active.current===request){active.current=null;setLoading(false)}
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(()=>{if(!active.current)void refresh()},5000);
    return () => {clearInterval(timer);const request=active.current;active.current=null;request?.abort()};
  }, [refresh]);

  // A reconnect or an empty poll must never take focus back from the reader.
  const visited = useRef('');
  useEffect(() => {
    function jump() {
      if (visited.current === location.hash || !/^#job-[a-zA-Z0-9_-]+$/.test(location.hash)) return;
      const row = document.getElementById(location.hash.slice(1));
      if (!row) return;
      visited.current = location.hash;
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: 'center' });
    }
    function navigate() {
      visited.current = '';
      jump();
    }
    jump();
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, [jobs]);

  const retry = async (job: JobItem) => {
    if (retrying || !job.recovery?.retry || !window.confirm('已核对上游尚未受理、限制已解除且预算充足？重新排队可能计费。')) return;
    setRetrying(job.id);
    setFeedback('');
    try {
      const response = await fetch(`/api/pipeline-jobs/${encodeURIComponent(job.id)}/retry`, {
        method: 'POST', headers: { ...authHeaders(), 'x-job-updated': job.updatedAt },
      });
      setFeedback(response.ok ? '已重新排队。' : '未能重投，请核对最新任务状态和项目权限。');
      await refresh();
    } catch {
      setFeedback('暂时无法确认重投结果，请先刷新查看队列。');
    } finally {
      setRetrying(null);
    }
  };

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <div className="flex items-center justify-between mb-1.5">
        <h1 className="text-xl font-bold text-white flex items-center gap-2">
          <QueueIcon className="w-5 h-5 text-[#E8C547]" /> {uiText("任务队列")}
        </h1>
        <button
          onClick={refresh}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-white/70 border border-[var(--border)] hover:border-[var(--border-hover)] hover:text-white transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" /> {uiText("刷新")}
        </button>
      </div>
      <p className="text-sm text-[var(--muted)] mb-4">
        {uiText("查看流水线进度，重投前请先核对上游受理记录和剩余额度。")}
      </p>

      {jobs.some(j => j.state === 'queued') && (
        <details className="mb-3 text-xs leading-6 text-white/70">
          <summary className="cursor-pointer text-white/90">{uiText("排队顺序怎么定？")}</summary>
          <p>{uiText("优先安排运行中任务较少的账号。每个账号最多同时执行两项，其中创作限一项。同等负载下，入队满两分钟的任务优先，其次是锁定稿单镜或单句重录，最后是常规任务。同档按入队时间排序。")}</p>
          <p>{uiText("暂停或待核对的任务暂不参与。短任务按镜数和句数判断，实际耗时取决于模型和素材。已开始的任务不会被中断。")}</p>
        </details>
      )}
      {!!jobs.length && <BatchRecovery ids={jobs.map(j => j.id)} refresh={refresh} />}
      <JobInbox onAccessChange={forgetJobs} />
      <QueueAnnouncer progress={progress} />
      {feedback && <p role="status" className="my-2 text-sm">{feedback}</p>}

      {!workerActive && (
        <div className="mb-4 px-4 py-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-200 text-sm">
          {uiText("当前未启用队列模式(")}<code className="text-amber-100">PIPELINE_QUEUE=1</code>{uiText(")— 创作走请求内联执行;重投的任务会入队等待队列模式开启。")}
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-white/60 text-sm py-12 justify-center">
          <Loader2 className="w-4 h-4 animate-spin" /> {uiText("加载中…")}
        </div>
      ) : !progress.connected ? null : jobs.length === 0 ? (
        <div className="text-white/60 text-sm py-16 text-center border border-dashed border-[var(--border)] rounded-2xl">
          {uiText("暂无任务记录。队列模式下在创作工坊 ROLL 即产生任务。")}
        </div>
      ) : (
        <div className="space-y-2.5">
          {jobs.map((j) => {
            const meta = STATE_META[j.state];
            return (
              <div key={j.id} id={'job-'+j.id} tabIndex={-1} className="target:ring-2 target:ring-amber-200 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
                <div className="flex items-center gap-3 flex-wrap">
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${meta.cls}`}>{meta.label}</span>
                  <span className="text-[11px] text-white/60 font-mono">{j.id}</span>
                  {j.step && (
                    <span className="text-[11px] text-white/70">{uiText("阶段:")}{Object.hasOwn(STEP_LABEL,j.step) ? STEP_LABEL[j.step] : '处理中'}</span>
                  )}
                  <span className="text-[11px] text-white/60">{uiText("尝试")} {j.attempts} {uiText("次")}</span>
                  <span className="text-[11px] text-white/60 ml-auto">{new Date(j.updatedAt || j.createdAt).toLocaleString()}</span>
                </div>
                {j.state === 'queued' && j.queueReason && (
                  <p className="mt-2 text-xs text-amber-200">{j.queueReason}</p>
                )}
                {j.ideaPreview && (
                  <p className="mt-1.5 text-xs text-white/70 truncate">{j.ideaPreview}</p>
                )}
                <div className="mt-2 flex items-center gap-2 flex-wrap">
                  <Link
                    href={`/projects/${encodeURIComponent(j.projectId)}`}
                    className="text-[11px] text-[#E8C547] hover:underline"
                  >
                    {uiText("查看项目 →")}
                  </Link>
                  {j.state === 'failed' && (
                    <>
                      <span className="text-xs text-rose-200 [overflow-wrap:anywhere]">
                        {j.recovery?.advice || '请先核对项目和回执。'}
                        {j.recovery?.waitSeconds ? ` 约 ${j.recovery.waitSeconds} 秒后可重投。` : ''}
                      </span>
                      {j.recovery?.retry ? (
                        <button type="button" onClick={() => retry(j)} disabled={!!retrying}
                          className="ml-auto inline-flex min-h-10 items-center gap-1 rounded-lg bg-amber-200 px-3 text-xs font-semibold text-black disabled:opacity-50">
                          {retrying === j.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                          {uiText("重投(断点续跑)")}
                        </button>
                      ) : j.recovery?.kind === 'budget' || j.recovery?.kind === 'quota' ? (
                        <Link className="ml-auto py-2 text-xs text-amber-200 underline" href="/dashboard/usage">{uiText("查看用量与预算")}</Link>
                      ) : ['retrieve', 'receipt', 'paused'].includes(j.recovery?.kind || '') ? (
                        <Link className="ml-auto py-2 text-xs text-amber-200 underline" href={`/projects/${encodeURIComponent(j.projectId)}#video-receipts`}>
                          {j.recovery?.kind === 'retrieve' ? '查看取回状态' : '前往监看台'}
                        </Link>
                      ) : null}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
