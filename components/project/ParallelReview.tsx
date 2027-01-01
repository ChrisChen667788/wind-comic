'use client';
import { useEffect, useState } from 'react';
import { getToken } from '@/lib/auth';
import { missingTracks, tracks, trackNames, type ReviewTracks, type Track } from '@/lib/review-tracks';
const labels = { approved: '已通过', changes: '待修改', pending: '待审' };
const button = 'rounded border border-white/20 px-2 py-1 hover:bg-white/10 disabled:opacity-40';
export function reviewAuth(): Record<string, string> {
  const token = getToken();
  return token ? { Authorization: 'Bearer ' + token } : {};
}
export function ParallelReview({ projectId, onChange }: { projectId: string; onChange?: () => void }) {
  const [data, setData] = useState<ReviewTracks>();
  const [active, setActive] = useState<Track>('art');
  const [notes, setNotes] = useState<Partial<Record<Track, string>>>({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/parallel-review';
  async function refresh(payload?: object, signal?: AbortSignal) {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(url, {
        method: payload ? 'PATCH' : 'GET',
        headers: { ...reviewAuth(), 'Content-Type': 'application/json' },
        cache: 'no-store',
        signal,
        body: payload ? JSON.stringify(payload) : undefined,
      });
      const next = await response.json();
      if (signal?.aborted) return;
      if (!response.ok) {
        if (response.status === 403 && !payload) {
          setDenied(true);
          return;
        }
        throw Error(next.message || '读取失败。');
      }
      setData(next);
      if (payload) onChange?.();
      if (payload && data?.round) setNotes((a) => ({ ...a, [active]: '' }));
    } catch (e) {
      if (!signal?.aborted) setMessage(e instanceof Error ? e.message : '审片操作失败。');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const ctrl = new AbortController();
    void refresh(undefined, ctrl.signal);
    return () => ctrl.abort();
  }, [projectId]);
  if (denied) return null;
  const current = data?.decisions[active],
    note = notes[active] ?? '';
  const decide = (status: 'approved' | 'changes') =>
    refresh({
      action: 'decide',
      round: data?.round,
      submittedAt: data?.submittedAt,
      track: active,
      revision: current?.revision,
      status,
      note,
    });
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-2 rounded border border-white/15 p-2 text-xs">
      <legend className="px-1 text-amber-200">并行审片</legend>
      {data &&
        !data.round &&
        (data.mayEnable ? (
          <>
            <p>启用后，每轮重新提交都需三项通过。提交人不能自审。</p>
            <button
              className={button}
              type="button"
              onClick={() => refresh({ action: 'enable', submittedAt: data.submittedAt })}
            >
              启用三路审片
            </button>
          </>
        ) : (
          <p>制片人尚未启用。</p>
        ))}
      {data?.round && current && (
        <>
          <div className="grid grid-cols-3 gap-1">
            {tracks.map((k) => (
              <button
                key={k}
                aria-pressed={active === k}
                onClick={() => setActive(k)}
                className={button + ' ' + (k === active ? 'border-amber-200 bg-amber-300/10' : '')}
                type="button"
              >
                <span className="block">{trackNames[k]}</span>
                <span className={data.decisions[k].status === 'changes' ? 'text-orange-200' : 'opacity-80'}>
                  {labels[data.decisions[k].status]}
                </span>
              </button>
            ))}
          </div>
          {current.note && (
            <p className="break-words">
              {trackNames[active]}意见 · {current.note}
            </p>
          )}
          {data.mayReview ? (
            <>
              <textarea
                aria-label={trackNames[active] + '审片意见'}
                placeholder="要求修改时必填"
                maxLength={500}
                rows={2}
                className="w-full rounded bg-black/40 p-2"
                value={note}
                onChange={(e) => setNotes({ ...notes, [active]: e.target.value })}
              />
              <div className="flex flex-wrap gap-1">
                <button type="button" className={button} onClick={() => decide('approved')}>
                  本项通过
                </button>
                <button
                  type="button"
                  className={button}
                  disabled={!note.trim()}
                  onClick={() => decide('changes')}
                >
                  要求修改
                </button>
              </div>
            </>
          ) : (
            <p>提交人不能自审。</p>
          )}
          <p>
            {missingTracks(data).length
              ? '尚未通过 · ' + missingTracks(data).join('、')
              : '三项已通过，可继续核对项目审批。'}
          </p>
        </>
      )}
      <button type="button" className={button} onClick={() => refresh()}>
        刷新三项意见
      </button>
      <p role="status" className="text-amber-300">
        {busy ? '读取中…' : message}
      </p>
    </fieldset>
  );
}
