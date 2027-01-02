'use client';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { getToken } from '@/lib/auth';
import { originLabels, type ShotOrigins, type ShotOrigin, type Origin } from '@/lib/shot-origins';
const action =
  'rounded-lg px-3 py-2 text-sm text-amber-100 disabled:opacity-50 hover:bg-white/10 focus-visible:outline focus-visible:outline-amber-300';
async function request(url: string, signal: AbortSignal, body?: object) {
  const token = getToken();
  const response = await fetch(url, {
    method: body ? 'PATCH' : 'GET',
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    cache: 'no-store',
    signal,
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || '请刷新后重试。');
  return result;
}
export function ShotOriginPanel({ projectId }: { projectId: string }) {
  const [open, toggle] = useState(false);
  return (
    <section className="cinema-card min-w-0 p-4">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 text-left"
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <span>实景与想象段落</span>
        <span className="text-xs text-white/60">{open ? '收起' : '按镜核对素材来源'}</span>
      </button>
      {open && (
        <OriginList
          key={projectId}
          url={'/api/projects/' + encodeURIComponent(projectId) + '/shot-origins'}
        />
      )}
    </section>
  );
}
function OriginList({ url }: { url: string }) {
  const [data, setData] = useState<ShotOrigins>();
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const active = useRef<AbortController | null>(null);
  const update = useCallback(
    async (row?: ShotOrigin, origin?: Origin) => {
      if (row && active.current) return;
      active.current?.abort();
      const c = new AbortController();
      active.current = c;
      setBusy(true);
      setError('');
      setMessage(row ? '正在保存…' : '正在核对本地素材…');
      try {
        const result = await request(
          url,
          c.signal,
          row ? { ref: row.ref, source: row.source, revision: row.revision, origin } : undefined,
        );
        if (c.signal.aborted) return;
        if (row && origin) {
          setData(
            (old) =>
              old && {
                ...old,
                entries: old.entries.map((x) =>
                  x.source === result.source ? { ...x, revision: result.revision, origin } : x,
                ),
              },
          );
          setMessage('已标记为' + originLabels[origin] + '，本集相同素材已同步。');
        } else {
          setData(result);
          setMessage('');
        }
      } catch (e) {
        if (!c.signal.aborted) {
          setData(undefined);
          setMessage('');
          setError(e instanceof Error ? e.message : '读取失败，请刷新。');
        }
      } finally {
        if (active.current === c) {
          setBusy(false);
          active.current = null;
        }
      }
    },
    [url],
  );
  useEffect(() => {
    void update();
    return () => active.current?.abort();
  }, [update]);
  const uses = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of data?.entries ?? []) if (e.source) counts.set(e.source, (counts.get(e.source) ?? 0) + 1);
    return counts;
  }, [data]);
  const rows = data?.entries.filter((r) => filter === 'all' || r.origin === filter) ?? [];
  const choices = Object.entries(originLabels);
  return (
    <div className="mt-4 space-y-3 text-sm">
      <p className="text-xs leading-5 text-white/70">
        人工分类按文件内容保存。本集重复使用会一起更新，其他集仅供参考。素材有变动时请刷新。
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {data && (
          <label>
            筛选{' '}
            <select
              aria-label="筛选来源"
              className="rounded-lg bg-zinc-950 p-2"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">全部（{data.entries.length}）</option>
              {choices.map(([k, v]) => (
                <option key={k} value={k}>
                  {v}（{data.entries.filter((x) => x.origin === k).length}）
                </option>
              ))}
            </select>
          </label>
        )}
        <button className={action} type="button" disabled={busy} onClick={() => update()}>
          刷新
        </button>
      </div>
      <p role="status" className="text-xs text-amber-100">
        {message}
      </p>
      {error && <p role="alert">{error}</p>}
      {data && !rows.length && (
        <p>{data.entries.length ? '没有符合条件的素材。' : '有编号的分镜或视频加入后，可在这里逐项核对。'}</p>
      )}
      <div className="grid max-h-[34rem] gap-2 overflow-auto sm:grid-cols-2">
        {rows.map((r) => {
          const name =
            '镜头 ' +
            r.shot +
            ' · ' +
            (r.kind === 'video' ? '视频' : '分镜') +
            ' v' +
            r.version +
            ' · 素材 ' +
            r.slot;
          const count = r.source ? (uses.get(r.source) ?? 1) : 0;
          return (
            <article
              key={r.ref}
              className="min-w-0 space-y-2 rounded-xl border border-white/10 bg-white/[.035] p-3"
            >
              <h4 className="font-medium">{name}</h4>
              {r.source ? (
                <p className="text-xs text-white/65">
                  素材编号 {r.source.slice(0, 8)}
                  {count > 1 ? ' · 本集共 ' + count + ' 处' : ''}
                </p>
              ) : (
                <p className="text-xs text-amber-100">待核 · 请先将素材保存到本地并确认可读。</p>
              )}
              {r.related.length > 0 && (
                <p className="text-xs text-sky-200">
                  {r.related.length > 1 ? '其他集分类有分歧' : '同系列参考'} ·{' '}
                  {r.related.map((v) => originLabels[v]).join('、')}
                </p>
              )}
              {data?.editable && r.source ? (
                <label className="flex flex-wrap items-center gap-2">
                  分类
                  <select
                    aria-label={name + ' 分类'}
                    value={r.origin}
                    disabled={busy}
                    className="rounded-lg border border-white/15 bg-zinc-950 p-2"
                    onChange={(e) => update(r, e.target.value as Origin)}
                  >
                    {choices.map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                r.source && <p>{originLabels[r.origin]}</p>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
