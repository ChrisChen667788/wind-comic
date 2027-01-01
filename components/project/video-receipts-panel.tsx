'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import type { SubmissionRecord } from '@/lib/video-submission';
import { videoCostSummary, formatVideoAmount, type VideoCostEvidence } from '@/lib/video-cost-evidence';
const statusNames = {
  sending: '已登记，正在提交',
  accepted: '已受理',
  uncertain: '待核对',
  rejected: '本次调用失败',
  finished: '已完成',
  reviewed: '已人工核对',
};
type Row = SubmissionRecord & { reviewable: boolean; cost?: VideoCostEvidence };
export function VideoReceiptsPanel({ projectId }: { projectId: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef(false);
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/video-receipts';
  const load = useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const r = await fetch(url, { cache: 'no-store' });
      if (!r.ok) throw Error();
      const data = await r.json();
      if (!Array.isArray(data.receipts)) throw Error();
      setRows(data.receipts);
      setMessage('');
    } catch {
      setRows([]);
      setMessage('无法读取回执，请检查项目权限和网络。');
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }, [url]);
  useEffect(() => {
    void load();
  }, [load]);
  async function verify(row: Row) {
    if (
      busy ||
      !row.reviewable ||
      !window.confirm(
        '我已核对服务商任务记录和账单，确认不需要继续等待。解除后允许另开任务，可能再次计费。此次操作不会提交视频，也不会取消上游任务。',
      )
    )
      return;
    setBusy(true);
    pending.current = true;
    try {
      const res = await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verified: true, id: row.id, revision: row.updated_at }),
      });
      if ([401, 403, 404].includes(res.status)) {
        // The account or its access to this project may have changed since the last read.
        setRows([]);
        setMessage('无法核对这条回执。请检查登录状态和项目权限后刷新。');
        return;
      }
      if (!res.ok) throw Error();
      pending.current = false;
      await load();
    } catch {
      setMessage('无法确认，可能已有状态变化。请刷新并重新核对。');
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }
  const totals = videoCostSummary(rows);
  return (
    <section className="space-y-3 rounded-xl border p-4" aria-label="视频提交回执">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">视频提交回执</h3>
        <button type="button" className="rounded border px-3 py-1 text-sm" onClick={load} disabled={busy}>
          刷新回执
        </button>
      </div>
      <p className="text-xs text-muted-foreground">
        显示整片生成最近 200
        条记录，待核对的镜头排在前面。受理不代表已扣费。断网后先查服务商记录，避免重复生成。
      </p>
      {rows.length > 0 && (
        <section className="space-y-1 text-xs" aria-label="本页视频费用">
          <h4 className="font-medium">本页视频费用</h4>
          <dl className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-md border p-2">
              <dt>上游回执 · {totals.receipt.count} 笔</dt>
              <dd className="font-mono">{formatVideoAmount(totals.receipt.cny)}</dd>
            </div>
            <div className="rounded-md border p-2">
              <dt>价目估算 · {totals.estimate.count} 笔</dt>
              <dd className="font-mono">{formatVideoAmount(totals.estimate.cny)}</dd>
            </div>
            <div className="rounded-md border p-2">
              <dt>费用未知 · {totals.unknown} 笔</dt>
              <dd>不计入小计</dd>
            </div>
          </dl>
          <p className="text-muted-foreground">
            仅统计下方回执。估算和预算预留都不能作为扣款凭证，最终金额请查服务商账单。
          </p>
        </section>
      )}
      {message && <p role="alert">{message}</p>}
      {!message && !busy && !rows.length && <p className="text-sm">尚无受理记录。</p>}
      <ol className="max-h-96 space-y-2 overflow-y-auto">
        {rows.map((row) => (
          <li key={row.id} className="space-y-2 rounded-lg bg-muted/40 p-3 text-sm [overflow-wrap:anywhere]">
            <div className="flex flex-wrap justify-between gap-1">
              <strong>
                镜头 {row.shot_number} · {row.provider}
              </strong>
              <span className={row.status === 'uncertain' ? 'text-amber-600 dark:text-amber-300' : ''}>
                {statusNames[row.status]}
              </span>
            </div>
            <div className="text-xs">
              登记于 {new Date(row.submitted_at).toLocaleString('zh-CN')} ·{' '}
              {row.accepted_at
                ? '受理于 ' + new Date(row.accepted_at).toLocaleString('zh-CN')
                : '未取得受理时间'}
            </div>
            <p className="text-xs">
              {row.cost?.source === 'receipt'
                ? '上游回执 ' + formatVideoAmount(row.cost.cny)
                : row.cost?.source === 'estimate'
                  ? '价目估算 ' +
                    formatVideoAmount(row.cost.cny) +
                    (row.cost.basis === 'tokens' ? '（按用量）' : '（插件提供）')
                  : '费用未知'}
            </p>
            <details className="text-xs">
              <summary className="cursor-pointer">幂等标识与回执摘要</summary>
              <p className="mt-1">本地标识 {row.id}</p>
              <p>任务号摘要 {row.receipt_digest || '未取得'}</p>
            </details>
            {row.reviewable && (
              <button
                disabled={busy}
                type="button"
                className="rounded border px-3 py-1 text-sm"
                onClick={() => verify(row)}
              >
                核对后解除暂停
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
