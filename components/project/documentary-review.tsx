'use client';
import { useState, useEffect, useRef } from 'react';
import { getToken } from '@/lib/auth';
import { reviewTypes, reviewStates, type ReviewBoard, type ReviewRow } from '@/lib/documentary-review';
const input = 'block min-w-0 w-full rounded-lg border border-white/15 bg-zinc-950 p-2 text-sm';
const action =
  'rounded-lg bg-white/10 px-3 py-2 text-xs text-amber-100 disabled:opacity-50 focus-visible:outline';
export function DocumentaryReview({ projectId }: { projectId: string }) {
  const [open, toggle] = useState(false);
  return (
    <section className="cinema-card min-w-0 p-4">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 text-left"
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <span>多方事实审核</span>
        <span className="text-xs text-white/60">{open ? '收起' : '地方顾问、景区与后期'}</span>
      </button>
      {open && (
        <Board
          key={projectId}
          url={'/api/projects/' + encodeURIComponent(projectId) + '/documentary-review'}
        />
      )}
    </section>
  );
}
function Board({ url }: { url: string }) {
  const [data, set] = useState<ReviewBoard>();
  const [filter, choose] = useState('all');
  const [mode, scope] = useState('all');
  const [busy, wait] = useState(true),
    [message, status] = useState(''),
    [error, report] = useState('');
  const [page, go] = useState(0);
  const active = useRef<AbortController | null>(null);
  async function load(body?: object) {
    active.current?.abort();
    const c = new AbortController();
    active.current = c;
    wait(true);
    report('');
    status(body ? '正在保存…' : '正在核对…');
    const token = getToken(),
      auth: Record<string, string> = token ? { Authorization: 'Bearer ' + token } : {};
    let saved = false;
    try {
      if (body) {
        const r = await fetch(url, {
          method: 'PATCH',
          headers: { ...auth, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: c.signal,
        });
        if (!r.ok) {
          if ([401, 403].includes(r.status)) set(undefined);
          throw Error((await r.json()).message);
        }
        saved = true;
      }
      const res = await fetch(url, { headers: auth, cache: 'no-store', signal: c.signal });
      const value = await res.json();
      if (c.signal.aborted) return;
      if (!res.ok) {
        set(undefined);
        throw Error(value.message);
      }
      set(value);
      status(saved ? '审核记录已更新。' : '');
    } catch (e) {
      if (!c.signal.aborted) {
        if (saved) set(undefined);
        status('');
        report(saved ? '已写入，请刷新以核对记录。' : e instanceof Error ? e.message : '暂时无法读取。');
      }
    } finally {
      if (c === active.current) {
        active.current = null;
        wait(false);
      }
    }
  }
  useEffect(() => {
    void load();
    return () => active.current?.abort();
  }, [url]);
  const results =
    data?.rows.filter(
      (row) =>
        (filter === 'all' || row.type === filter) &&
        (mode === 'all' ||
          (mode === 'mine' ? row.mine : mode === 'return' ? row.state === 'return' : row.state !== 'pass')),
    ) ?? [];
  const pages = Math.max(1, Math.ceil(results.length / 16)),
    p = Math.min(page, pages - 1);
  return (
    <div className="mt-4 space-y-3 text-sm">
      <p className="text-xs leading-5 text-white/70">
        制片人从现有成员中分配审核项。请在项目中核对原件，只有指定成员能提交意见。退回时请写明需要修改的位置。
      </p>
      <div className="grid min-w-0 grid-cols-2 gap-2">
        <select
          className={input}
          aria-label="按审核分工"
          value={filter}
          onChange={(e) => {
            choose(e.target.value);
            go(0);
          }}
        >
          <option value="all">全部分工</option>
          {Object.entries(reviewTypes).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select
          className={input}
          aria-label="按审核状态"
          value={mode}
          onChange={(e) => {
            scope(e.target.value);
            go(0);
          }}
        >
          <option value="all">全部状态</option>
          <option value="mine">分给我的</option>
          <option value="return">已退回</option>
          <option value="pending">尚未通过</option>
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} className={action} onClick={() => load()}>
          刷新
        </button>
        <span role="status">{message}</span>
      </div>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          {pages > 1 && (
            <div className="flex items-center gap-2">
              <button type="button" className={action} disabled={p === 0} onClick={() => go(p - 1)}>
                上一页
              </button>
              {p + 1} / {pages}
              <button type="button" className={action} disabled={p === pages - 1} onClick={() => go(p + 1)}>
                下一页
              </button>
            </div>
          )}
          {!results.length && <p>暂无匹配项。请先登记史料、镜头来源或对白字幕。</p>}
          <div className="grid max-h-[36rem] gap-2 overflow-auto sm:grid-cols-2">
            {results.slice(p * 16, p * 16 + 16).map((r) => (
              <Assignment
                key={r.key + r.binding + r.revision}
                row={r}
                data={data}
                busy={busy}
                submit={load}
              />
            ))}
          </div>
          {!!data.returns.length && (
            <details>
              <summary className="cursor-pointer">退回历史（{data.returns.length}）</summary>
              <ol className="max-h-52 space-y-1 overflow-auto">
                {data.returns.map((r) => (
                  <li key={r.key + r.revision} className="break-words rounded-lg bg-white/5 p-2">
                    镜头 {r.shot} · {reviewTypes[r.type]} ·{' '}
                    {data.people.find((x) => x.seat === r.seat)?.label ?? '原成员已离开'} · 修订 {r.revision}
                    <p>{r.note}</p>
                  </li>
                ))}
              </ol>
            </details>
          )}
        </>
      )}
    </div>
  );
}
function Assignment({
  row: r,
  data,
  busy,
  submit,
}: {
  row: ReviewRow;
  data: ReviewBoard;
  busy: boolean;
  submit: (body: object) => void;
}) {
  const [seat, assign] = useState(r.assignee);
  const [note, edit] = useState('');
  const request = (action: string) =>
    submit({ action, seat, note, key: r.key, binding: r.binding, revision: r.revision });
  return (
    <article className="min-w-0 space-y-2 break-words rounded-xl border border-white/10 p-3">
      <h4>
        镜头 {r.shot} · {reviewTypes[r.type]}
      </h4>
      <p>{r.title}</p>
      <p className={r.state === 'pass' ? 'text-emerald-200' : 'text-amber-100'}>
        {reviewStates[r.state]} · {data.people.find((x) => x.seat === r.assignee)?.label ?? '待指定'}
      </p>
      {r.note && (
        <p>
          {r.state === 'stale' || r.state === 'missing' ? '上版意见' : '审核意见'} · {r.note}
        </p>
      )}
      {!r.ready && (
        <p className="text-xs">
          请先
          {r.type === 'fact'
            ? '核实史料和引用对象'
            : r.type === 'visual'
              ? '核对本地画面和来源分类'
              : '核对字幕内容和时间'}
          。
        </p>
      )}
      {data.owner && r.ready && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            className={input}
            aria-label="审核人"
            value={seat}
            disabled={busy}
            onChange={(e) => assign(e.target.value)}
          >
            <option value="">选择审核人</option>
            {data.people.map((p) => (
              <option key={p.seat} value={p.seat}>
                {p.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={action}
            disabled={busy || !seat || (seat === r.assignee && r.state !== 'stale')}
            onClick={() => request('assign')}
          >
            分配审核
          </button>
        </div>
      )}
      {r.mine && r.ready && r.state !== 'stale' && (
        <div className="flex flex-wrap gap-2">
          <input
            aria-label="审核意见"
            className={input}
            maxLength={240}
            placeholder="退回请填写原因"
            value={note}
            disabled={busy}
            onChange={(e) => edit(e.target.value)}
          />
          <button type="button" className={action} disabled={busy} onClick={() => request('pass')}>
            通过
          </button>
          <button
            type="button"
            className={action}
            disabled={busy || !note.trim()}
            onClick={() => request('return')}
          >
            退回
          </button>
        </div>
      )}
    </article>
  );
}
