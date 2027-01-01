'use client';
import { useRef, useState } from 'react';
import { getToken } from '@/lib/auth';
import type { ResumePreview } from '@/lib/repos/batch-recovery-repo';

const button = 'min-h-10 rounded-lg border border-white/20 px-3 py-2 text-xs disabled:opacity-40';
export function BatchRecovery({ ids, refresh }: { ids: string[]; refresh: () => Promise<void> }) {
  const [snapshot, save] = useState<ResumePreview>();
  const [busy, lock] = useState(false);
  const [status, notify] = useState('');
  const pending = useRef(false);
  const key = JSON.stringify([...ids].sort());
  const matches = !!snapshot && JSON.stringify(snapshot.rows.map((row) => row.id)) === key;
  const [selected, setSelected] = useState<string[]>([]);
  const eligible = snapshot?.rows.filter((row) => row.group === 'ready') ?? [];
  const chosen = eligible.filter((row) => selected.includes(row.id));
  const ready = chosen.length;
  const subtotal = chosen.reduce((sum, row) => sum + Math.round((row.estimate ?? 0) * 100), 0) / 100;
  const cost = subtotal.toFixed(2);
  const partial = ready < eligible.length;
  async function run(resume: boolean) {
    if (pending.current || !ids.length) return;
    if (
      resume &&
      (!ready ||
        !matches ||
        !window.confirm(`确认恢复已选的 ${ready} 项？按整条重做估算约 ¥${cost}，可能产生实际费用。请先核对订单与预算。`))
    )
      return;
    pending.current = true;
    lock(true);
    notify('');
    try {
      const token = getToken();
      const r = await fetch('/api/pipeline-jobs/recovery', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(
          resume
            ? {
                action: partial ? 'resume_selected' : 'resume',
                ids,
                preview: snapshot,
                confirmed: true,
                ...(partial && { selected: chosen.map((row) => row.id) }),
              }
            : { action: 'preview', ids },
        ),
      });
      if (!r.ok) {
        save(undefined);
        if (resume && partial && r.status === 400) {
          notify('服务端未接受勾选的任务。请核对版本并重新预览。');
        } else {
          notify(r.status === 409 ? '任务或权限已变化，请刷新后重新预览。' : '操作未确认，请先刷新查看队列。');
        }
        return;
      }
      const data = await r.json();
      if (resume) {
        save(undefined);
        notify('已重新排队 ' + data.queued + ' 项。' + (data.active ? '' : '当前未启用队列执行。'));
        await refresh();
      } else if (Array.isArray(data.rows)) {
        setSelected(data.rows.filter((row: ResumePreview['rows'][number]) => row.group === 'ready')
          .map((row: ResumePreview['rows'][number]) => row.id));
        save(data);
      } else throw Error();
    } catch {
      save(undefined);
      notify('无法核实最新状态。请先刷新队列，避免重复提交。');
    } finally {
      pending.current = false;
      lock(false);
    }
  }
  return (
    <section
      aria-label="批次恢复预览"
      className="mb-4 space-y-3 rounded-xl border border-white/15 p-4 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">批次恢复</h2>
        <button
          type="button"
          className={button}
          onClick={() => void run(false)}
          disabled={busy || !ids.length}
        >
          {busy ? '核对中…' : '预览本页任务'}
        </button>
      </div>
      <p className="text-xs text-white/70">
        只核对列表中的最近 {ids.length} 项。预览不启动任务。请先排除服务商已受理的订单。
      </p>
      {status && <p role="status">{status}</p>}
      {snapshot && !matches && <p>列表已变化，请重新预览。</p>}
      {snapshot && matches && (
        <>
          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            {(
              [
                ['done', '已完成'],
                ['active', '运行或排队'],
                ['ready', '可恢复'],
                ['review', '需核对'],
              ] as const
            ).map(([group, label]) => (
              <div key={group} className="rounded-lg bg-white/5 p-3">
                <span>{label}</span>
                <strong className="ml-1 text-base">
                  {snapshot.rows.filter((row) => row.group === group).length}
                </strong>
              </div>
            ))}
          </div>
          <p className="text-xs" aria-live="polite">
            已选 {ready} 项，按整条重做估算约 ¥{cost}。未扣减可复用成果。需核对的{' '}
            {snapshot.unknown} 项未计价，不会批量重投。
          </p>
          <ul className="max-h-52 divide-y divide-white/10 overflow-y-auto text-xs">
            {snapshot.rows.map((row) => (
              <li className="flex flex-wrap items-center justify-between gap-2 py-2" key={row.id}>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <label className="flex min-h-10 min-w-0 items-center gap-2 break-all font-mono">
                    {row.group === 'ready' && (
                      <input
                        type="checkbox"
                        aria-label={'恢复任务 ' + row.id}
                        checked={selected.includes(row.id)}
                        disabled={busy}
                        className="size-5 shrink-0"
                        onChange={(e) => {
                          const checked = e.currentTarget.checked;
                          setSelected((ids) => checked ? [...ids, row.id] : ids.filter((id) => id !== row.id));
                        }}
                      />
                    )}
                    {row.id}
                  </label>
                  {row.projectId && (
                    <a className="underline underline-offset-2" href={'/projects/' + encodeURIComponent(row.projectId)}
                      target="_blank" rel="noopener noreferrer" aria-label={'查看任务 ' + row.id + ' 的项目（新窗口）'}>
                      查看项目
                    </a>
                  )}
                </div>
                <span>
                  {row.reason}
                  {row.estimate !== null ? ' · 约 ¥' + row.estimate.toFixed(2) : ''}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={button + ' bg-amber-200 text-black'}
              disabled={busy || !ready}
              onClick={() => void run(true)}
            >
              恢复 {ready} 项
            </button>
            <button type="button" className={button} disabled={busy} onClick={() => save(undefined)}>
              收起预览
            </button>
          </div>
        </>
      )}
    </section>
  );
}
