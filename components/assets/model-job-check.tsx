'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

import { useEffect, useRef, useState } from 'react';
import type { GenerateJob } from '@/lib/stage-model-generate';

const POLL_MS = 3000;
const time = (t: number) => new Date(t).toLocaleTimeString(undefined, {hour12:false});
interface Props {
  job: GenerateJob;
  request: (init?: RequestInit) => RequestInit;
  onProgress: (job: GenerateJob) => void;
}

/** Each row owns its timer. A long download must not delay progress on another order. */
export function ModelJobCheck({ job, request, onProgress }: Props) {
  const uiText = useWorkbenchText();
  const [last, setLast] = useState<number>();
  const [next, setNext] = useState<number>();
  const [checking, setChecking] = useState(false);
  const [warning, setWarning] = useState('');
  const requestRef = useRef(request);
  requestRef.current = request;
  const checkNow = useRef<() => void>(() => {});
  const active = job.status !== 'failed' && job.status !== 'done';
  const id = job.id;

  useEffect(() => {
    if (!active) return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    let flight: AbortController | null = null;
    let misses = 0;
    function schedule() {
      const delay = Math.min(30_000, POLL_MS * 2 ** Math.min(misses,4));
      setNext(Date.now()+delay);
      timer = setTimeout(check, delay);
    }
    async function check() {
      if (closed || flight) return;
      clearTimeout(timer);
      setChecking(true);
      setNext(undefined);
      flight = new AbortController();
      const signal = flight.signal;
      // A status GET may also import the completed file. Allow the route its full 180 s.
      const timeout = setTimeout(() => flight?.abort(), 185_000);
      let again = true;
      try {
        const response = await fetch('/api/stage-models/generate/' + encodeURIComponent(id), {
          ...requestRef.current(), method:'GET', cache:'no-store', signal,
        });
        if (closed) return;
        if ([401,403,404].includes(response.status)) {
          again = false;
          setWarning('当前账号无法查看原任务。请核对登录状态和任务记录，再手动查询。');
          return;
        }
        if (!response.ok) throw Error('unavailable');
        const data = await response.json();
        const updated = data?.job as GenerateJob | undefined;
        if (closed) return;
        if (signal.aborted || updated?.id !== id ||
            !['submitting','running','saving','failed','done'].includes(updated.status)) throw Error('invalid status');
        misses = 0;
        setWarning('');
        setLast(Date.now());
        again = updated.status !== 'done' && updated.status !== 'failed';
        onProgress(updated);
      } catch {
        if (!closed) {
          misses++;
          setWarning('本次未查到进度，只会继续查询原任务，不会重新提交。');
        }
      } finally {
        clearTimeout(timeout);
        flight = null;
        if (!closed) {
          setChecking(false);
          if (again) schedule();
        }
      }
    }
    checkNow.current = check;
    schedule();
    return () => {
      closed = true;
      clearTimeout(timer);
      flight?.abort();
    };
  }, [id, active, onProgress]);

  const changed = Date.parse(job.updatedAt ?? '');
  return (
    <div className="flex basis-full flex-wrap items-center gap-x-3 gap-y-1">
      {last != null ? <span>{uiText("上次查到进度")} {time(last)}</span> :
        Number.isFinite(changed) && <span>{uiText("任务更新")} {new Date(changed).toLocaleString()}</span>}
      {job.fileUrl ? <span>{uiText("已保留原文件")}</span> : <span>{uiText("当前无原文件可下载")}</span>}
      {active && <>
        {next != null && <span>{uiText("下次自动查询")} {time(next)}</span>}
        <button type="button" className="underline disabled:opacity-60" disabled={checking}
          onClick={() => checkNow.current()}>{checking ? uiText("查询中…") : uiText("查询原任务")}</button>
        {warning && <span className="text-[var(--cinema-amber)]">{warning}</span>}
      </>}
    </div>
  );
}
