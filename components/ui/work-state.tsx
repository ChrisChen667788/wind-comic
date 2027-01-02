'use client';
import { CheckCircle, Clock, PauseCircle, PlayCircle, Warning, Eye, Hourglass } from '@phosphor-icons/react';
import { useWorkbenchText } from '@/hooks/use-workbench-text';
import type { ProgressItem } from '@/lib/queue-progress';
import type { RenderStatus } from '@/lib/render-loop';

const cues = {
  pending: [Clock, '待处理', 'text-slate-200'],
  queued: [Clock, '排队中', 'text-amber-200'],
  active: [PlayCircle, '渲染中…', 'text-sky-200'],
  running: [PlayCircle, '执行中', 'text-sky-200'],
  paused: [PauseCircle, '已暂停', 'text-amber-200'],
  review: [Eye, '待核对', 'text-amber-200'],
  failed: [Warning, '执行失败', 'text-rose-200'],
  done: [CheckCircle, '已完成', 'text-emerald-200'],
  loading: [Hourglass, '加载中…', 'text-slate-100'],
} as const;

export function jobStateCue(job: Pick<ProgressItem, 'state' | 'step'>) {
  if (job.state !== 'running') return job.state;
  if (job.step === 'video-paused') return 'paused';
  if (job.step === 'video-review') return 'review';
  return 'running';
}

export function WorkState({ state }: { state: RenderStatus | ReturnType<typeof jobStateCue> | 'loading' }) {
  const text = useWorkbenchText();
  const [Icon, label, color] = cues[state];
  return (
    <span
      data-work-state={state}
      className={
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-semibold leading-5 ' +
        color
      }
    >
      <Icon aria-hidden="true" size={15} weight="bold" className="shrink-0" />
      {text(label)}
    </span>
  );
}
