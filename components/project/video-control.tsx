'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import type { videoControl } from '@/lib/repos/video-control-repo';
type Page = Awaited<ReturnType<typeof videoControl>>;
const button = 'min-h-10 rounded-lg border border-white/25 px-3 py-2 text-xs disabled:opacity-40';
const states: Record<string, string> = {
  sending: '正在提交',
  accepted: '已受理',
  uncertain: '待核对',
  finished: '已返回结果',
  rejected: '本次调用失败',
  reviewed: '已人工核对',
};
export function VideoControl({ projectId }: { projectId: string }) {
  const [page, setPage] = useState<Page>();
  const [busy, setBusy] = useState(true);
  const [message, notify] = useState('');
  const [denied, setDenied] = useState(false);
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/video-control';
  const [orderPage, setOrderPage] = useState(1);
  const ticket = useRef(0);
  const pending = useRef(false);
  const activePage = useRef(1);
  const refresh = useCallback(
    async (body?: object, target = activePage.current) => {
      if (pending.current) return;
      pending.current = true;
      const key = ++ticket.current;
      setBusy(true);
      let info = '';
      try {
        if (body) {
          const changed = await fetch(url, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          if (key !== ticket.current) return;
          if ([401, 403, 404].includes(changed.status)) {
            setPage(undefined);
            setDenied(true);
            return;
          }
          if (!changed.ok)
            info = changed.status === 409 ? '状态已变化，请按最新记录核对。' : '操作未生效，请核对权限。';
        }
        const endpoint = target === 1 ? url : url + '?page=' + target;
        const response = await fetch(endpoint, { cache: 'no-store' });
        if (key !== ticket.current) return;
        if (response.status === 401 || response.status === 403 || response.status === 404) {
          setDenied(true);
          setPage(undefined);
          return;
        }
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!Array.isArray(data?.rows) || typeof data.paused !== 'boolean') throw Error();
        if (key !== ticket.current) return;
        setDenied(false);
        setPage(data);
        setOrderPage(target);
        activePage.current = target;
        notify(info);
      } catch {
        if (key === ticket.current) {
          setPage(undefined);
          notify('无法核对当前状态。请刷新后再操作。');
        }
      } finally {
        if (key === ticket.current) {
          pending.current = false;
          setBusy(false);
        }
      }
    },
    [url],
  );
  useEffect(() => {
    const load = () => void refresh();
    load();
    window.addEventListener('online', load);
    return () => {
      ticket.current++;
      pending.current = false;
      window.removeEventListener('online', load);
    };
  }, [refresh]);
  if (denied) return null;
  return (
    <section className="space-y-3 rounded-xl border p-4 text-sm" aria-label="视频提交控制">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">创作队列与视频提交</h3>
        <button type="button" className={button} disabled={busy} onClick={() => void refresh()}>
          {busy ? '核对中…' : '刷新状态'}
        </button>
      </div>
      {message && <p role="alert">{message}</p>}
      {page && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status">
              {page.paused ? '已暂停新提交' : '允许新提交'} · 在途或待核对 {page.total} 笔
            </p>
            <button
              type="button"
              className={button + ' bg-amber-200 text-black font-medium'}
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    page.paused
                      ? '解除后队列可以自动续跑，可能产生新费用。确认继续？'
                      : '暂停本项目新创作任务和后续视频提交？已登记订单继续处理，可能计费。',
                  )
                ) {
                  void refresh({ paused: !page.paused, revision: page.revision });
                }
              }}
            >
              {page.paused ? '解除暂停' : '暂停新提交'}
            </button>
          </div>
          <p className="text-xs text-white/75">
            只影响本项目的创作队列与制作主流程中的视频订单。已登记订单仍会返回，其他工序及独立工具可能继续计费。排队任务保留原有
            24 小时期限。
          </p>
          {!!page.total && (
            <>
              <p>
                在途费用预估 · {page.estimate === null ? '暂无可估金额' : '约 ¥' + page.estimate.toFixed(2)}
                {page.unknown > 0 ? '，另有 ' + page.unknown + ' 笔无法估价' : ''}
              </p>
              <p className="text-xs text-white/75">
                按计划秒数与引擎参考价估计，未扣除可能已结算的金额。取消需自行联系服务商，以下操作只记录核对进度。金额以服务商账单为准。
              </p>
            </>
          )}
          {!!page.rows.length && (
            <ul key={orderPage} className="max-h-72 divide-y divide-white/15 overflow-y-auto">
              {page.rows.map((row) => {
                const requested = row.cancellation === 'requested';
                const confirmed = row.cancellation === 'confirmed';
                const late = row.status === 'finished' && !!row.cancellation;
                const actionable = !confirmed && (row.status === 'accepted' || row.status === 'uncertain');
                return (
                  <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div className="min-w-0 text-xs">
                      <p>
                        镜头 {row.shot_number} · {states[row.status] ?? '请核对'}
                        {confirmed ? ' · 已记录服务商确认取消' : requested ? ' · 已请求取消，待确认' : ''}
                      </p>
                      <p className="text-white/70">{new Date(row.updated_at).toLocaleString()}</p>
                      {late && <p className="text-amber-200">取消后仍收到结果，请核对视频回执和实际费用。</p>}
                    </div>
                    {actionable && (
                      <button
                        type="button"
                        disabled={busy}
                        className={button}
                        onClick={() => {
                          if (
                            window.confirm(
                              requested
                                ? '已取得服务商明确的取消确认？此记录不会免除费用或停止对账。'
                                : '已在服务商侧申请取消该订单？此处只做记录，不会发送取消请求。',
                            )
                          ) {
                            void refresh({
                              id: row.id,
                              updated: row.updated_at,
                              note: requested ? 'confirmed' : 'requested',
                              checked: true,
                            });
                          }
                        }}
                      >
                        {requested ? '记录已确认取消' : '记录已申请取消'}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {(orderPage > 1 || page.hasMore) && (
            <nav aria-label="视频订单翻页" className="space-y-2 text-xs">
              <p aria-live="polite">
                {page.rows.length ? '优先显示在途订单，费用按整个项目估算。' : '本页已无记录，请返回上一页。'}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={button} disabled={busy || orderPage === 1}
                  onClick={() => void refresh(undefined, orderPage - 1)}>上一页</button>
                <span aria-live="polite">第 {orderPage} 页</span>
                <button type="button" className={button} disabled={busy || !page.hasMore}
                  onClick={() => void refresh(undefined, orderPage + 1)}>下一页</button>
              </div>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
