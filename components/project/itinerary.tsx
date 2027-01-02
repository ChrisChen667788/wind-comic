'use client';
import { useState, useRef, useEffect } from 'react';
import { getToken } from '@/lib/auth';
import { maxStops, cutaway, routeIssues, type TripReview, type Itinerary } from '@/lib/itinerary';
const btn =
  'rounded-lg px-3 py-2 text-xs text-amber-100 bg-white/5 hover:bg-white/10 disabled:opacity-40 focus-visible:outline';
const select = 'block w-full min-w-0 rounded-lg border border-white/15 bg-zinc-950 p-2 text-sm';
export function ItineraryPanel({ projectId }: { projectId: string }) {
  const [open, toggle] = useState(false);
  const [dirty, change] = useState(false);
  return (
    <section className="cinema-card min-w-0 p-4">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 text-left"
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <span>路线顺序检查</span>
        <span className="text-xs text-white/60">
          {dirty ? '行程尚未保存' : open ? '收起' : '按行程表查缺漏'}
        </span>
      </button>
      {(open || dirty) && (
        <div hidden={!open}>
          <Trip
            key={projectId}
            url={'/api/projects/' + encodeURIComponent(projectId) + '/itinerary'}
            dirty={dirty}
            change={change}
          />
        </div>
      )}
    </section>
  );
}
function Trip({ url, dirty, change }: { url: string; dirty: boolean; change: (v: boolean) => void }) {
  const [draft, setDraft] = useState<TripReview>();
  const [place, choose] = useState('');
  const [message, setMessage] = useState(''),
    [error, report] = useState('');
  const [busy, wait] = useState(true),
    [discard, confirmDiscard] = useState(false);
  const req = useRef<AbortController | null>(null);
  const visit = useRef(0);
  const [page, go] = useState(0);
  const size = 24;
  async function load(save?: TripReview) {
    req.current?.abort();
    const controller = new AbortController();
    req.current = controller;
    wait(true);
    setMessage(save ? '正在保存…' : '正在读取…');
    report('');
    confirmDiscard(false);
    const token = getToken();
    try {
      const current = save && new Set(save.boards.map((x) => x.board));
      const response = await fetch(url, {
        method: save ? 'PUT' : 'GET',
        headers: {
          ...(save ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        cache: 'no-store',
        signal: controller.signal,
        body: save
          ? JSON.stringify({
              snapshot: save.snapshot,
              revision: save.revision,
              stops: save.stops,
              assignments: save.assignments.filter((a) => current?.has(a.board)),
            })
          : undefined,
      });
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        if ([401, 403, 404].includes(response.status)) {
          setDraft(undefined);
          change(false);
        }
        report(result.message || '暂时无法核对行程。');
        setMessage('');
        return;
      }
      if (!save) go(0);
      setDraft(result);
      change(false);
      choose(result.places[0]?.location ?? '');
      setMessage(save ? '行程已保存。' : '');
    } catch {
      if (!controller.signal.aborted) {
        setMessage('');
        report('暂时无法核对行程，请重试。');
      }
    } finally {
      if (req.current === controller) {
        wait(false);
        req.current = null;
      }
    }
  }
  useEffect(() => {
    void load();
    return () => req.current?.abort();
  }, [url]);
  function edit(delta: Partial<Itinerary>) {
    if (!draft?.editable || busy) return;
    setDraft({ ...draft, ...delta });
    setMessage('');
    report('');
    change(true);
    confirmDiscard(false);
  }
  function add() {
    const p = draft?.places.find((x) => x.location === place);
    if (!p || !draft || draft.stops.length >= maxStops) return;
    let id: string;
    do {
      id = 'visit-' + ++visit.current;
    } while (draft.stops.some((s) => s.id === id));
    edit({ stops: [...draft.stops, { id, location: p.location, revision: p.revision }] });
  }
  function move(i: number, delta: number) {
    if (!draft || i + delta < 0 || i + delta >= draft.stops.length) return;
    const stops = [...draft.stops];
    stops.splice(i + delta, 0, ...stops.splice(i, 1));
    edit({ stops });
  }
  function drop(id: string) {
    if (!draft) return;
    edit({
      stops: draft.stops.filter((s) => s.id !== id),
      assignments: draft.stops.length === 1 ? [] : draft.assignments.filter((a) => a.stop !== id),
    });
  }
  const issues = draft ? routeIssues(draft, draft) : [];
  const options = new Map(draft?.places.map((x) => [x.location, x]));
  const labels =
    draft?.stops.map((s, i) => '第 ' + (i + 1) + ' 站 ' + (options.get(s.location)?.title ?? '资料缺失')) ??
    [];
  const assigned = new Map(draft?.assignments.map((a) => [a.board, a.stop]));
  const current = new Set(draft?.boards.map((b) => b.board));
  const removed = draft?.assignments.some((a) => !current.has(a.board));
  return (
    <div className="mt-4 space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          className={btn}
          onClick={() => (dirty ? confirmDiscard(true) : load())}
        >
          刷新
        </button>
        {draft?.editable && (
          <button
            type="button"
            className={btn}
            disabled={busy || (!dirty && !removed)}
            onClick={() => load(draft)}
          >
            保存行程
          </button>
        )}
        <span className="text-xs" role="status">
          {message}
        </span>
      </div>
      {discard && (
        <div className="flex flex-wrap items-center gap-2">
          <span>刷新会丢弃未保存的改动。</span>
          <button type="button" className={btn} onClick={() => load()}>
            丢弃并刷新
          </button>
          <button type="button" className={btn} onClick={() => confirmDiscard(false)}>
            保留草稿
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {draft && (
        <>
          <p className="text-xs leading-5 text-white/70">
            按实际行程逐站添加，往返可重复选择。下方按分镜编号核对，过场不计入站点。
            {removed ? '保存时会清除已移除分镜的分配。' : ''}
          </p>
          {draft.editable &&
            (draft.places.length ? (
              <div className="flex items-end gap-2">
                <label className="min-w-0 flex-1">
                  景点资料卡
                  <select
                    className={select}
                    disabled={busy}
                    value={place}
                    onChange={(e) => choose(e.target.value)}
                  >
                    {draft.places.map((p) => (
                      <option key={p.location} value={p.location}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className={btn}
                  disabled={busy || !place || draft.stops.length >= maxStops}
                  onClick={add}
                >
                  添加站点
                </button>
              </div>
            ) : (
              <p>请先在景点资料卡中登记行程地点。</p>
            ))}
          <ol className="max-h-60 space-y-2 overflow-auto">
            {draft.stops.map((s, i) => {
              const p = options.get(s.location);
              return (
                <li
                  className="flex flex-wrap items-center justify-between gap-1 rounded-lg bg-white/5 p-2"
                  key={s.id}
                >
                  <span className="break-all">{labels[i]}</span>
                  {draft.editable && (
                    <div className="flex flex-wrap gap-1">
                      {p && p.revision !== s.revision && (
                        <button
                          type="button"
                          className={btn}
                          disabled={busy}
                          onClick={() =>
                            edit({
                              stops: draft.stops.map((x) =>
                                x.id === s.id ? { ...x, revision: p.revision } : x,
                              ),
                            })
                          }
                        >
                          确认新版资料
                        </button>
                      )}
                      {[-1, 1].map((d) => (
                        <button
                          key={d}
                          type="button"
                          disabled={busy || i + d < 0 || i + d >= draft.stops.length}
                          className={btn}
                          aria-label={'第 ' + (i + 1) + ' 站' + (d < 0 ? '上移' : '下移')}
                          onClick={() => move(i, d)}
                        >
                          {d < 0 ? '上移' : '下移'}
                        </button>
                      ))}
                      <button
                        type="button"
                        className={btn}
                        disabled={busy}
                        aria-label={'移除第 ' + (i + 1) + ' 站'}
                        onClick={() => drop(s.id)}
                      >
                        移除
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          {draft.stops.length > 0 && draft.boards.length > size && (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={btn} disabled={page === 0} onClick={() => go(page - 1)}>
                上一页
              </button>
              <span>
                分镜 {page + 1} / {Math.ceil(draft.boards.length / size)} 页
              </span>
              <button
                type="button"
                className={btn}
                disabled={(page + 1) * size >= draft.boards.length}
                onClick={() => go(page + 1)}
              >
                下一页
              </button>
            </div>
          )}
          {draft.stops.length > 0 && (
            <div className="grid max-h-72 gap-2 overflow-auto sm:grid-cols-2">
              {draft.boards.slice(page * size, (page + 1) * size).map((b) => (
                <label key={b.board} className="min-w-0">
                  镜头 {b.shot}
                  <select
                    className={select}
                    aria-label={'镜头 ' + b.shot + ' 站点'}
                    disabled={busy || !draft.editable}
                    value={assigned.get(b.board) ?? ''}
                    onChange={(e) => {
                      const rest = draft.assignments.filter((a) => a.board !== b.board);
                      if (e.target.value) rest.push({ board: b.board, stop: e.target.value });
                      edit({ assignments: rest });
                    }}
                  >
                    <option value="">待分配</option>
                    <option value={cutaway}>过场 · 不计站点</option>
                    {draft.stops.map((s, i) => (
                      <option key={s.id} value={s.id}>
                        {labels[i]}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}
          <div className="max-h-44 space-y-1 overflow-auto rounded-lg bg-white/5 p-3" aria-live="polite">
            {issues.length ? (
              issues.map((text, i) => (
                <p className="break-words text-amber-100" key={i}>
                  {text}
                </p>
              ))
            ) : (
              <p className="text-emerald-200">站点齐全，分镜顺序与行程表一致。</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
