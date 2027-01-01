'use client';
import { useEffect, useState, useRef } from 'react';
import { getToken } from '@/lib/auth';

type Tile = { id: string; imageUrl: string; variantLabel: string };
type Snapshot = {
  owner: boolean;
  tiles: Tile[];
  setId: string;
  revision: string;
  current: string | null;
  proposed: string | null;
};
type Props = {
  projectId: string;
  shotNumber: number;
  setId?: string;
  draft?: string;
  onPick: (url: string) => void;
};

function headers(): Record<string, string> {
  const token = getToken();
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) };
}

// Opened on demand so reopening an existing batch never starts another generation.
export function CandidateReview({ projectId, shotNumber, setId, draft, onPick }: Props) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [open, setOpen] = useState(!!draft);
  const [mine, choose] = useState(draft || '');
  const [receipt, remember] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, notify] = useState('');
  const [reload, refresh] = useState(0);
  const base = '/api/projects/' + encodeURIComponent(projectId) + '/candidates/';
  const pinned = useRef(setId);
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    const params = new URLSearchParams({ shot: String(shotNumber) });
    if (pinned.current) params.set('setId', pinned.current);
    setBusy(true);
    fetch(base + 'review?' + params, { headers: headers(), signal: abort.signal, cache: 'no-store' })
      .then(async (response) => {
        const body = await response.json();
        if (abort.signal.aborted) return;
        if (!response.ok) {
          setSnapshot(undefined);
          notify(body.error || '读取失败，请重试。');
          return;
        }
        pinned.current = body.setId;
        setSnapshot(body);
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setSnapshot(undefined);
          notify('读取失败，已保留本次选择。');
        }
      })
      .finally(() => {
        if (!abort.signal.aborted) setBusy(false);
      });
    return () => abort.abort();
  }, [base, shotNumber, open, reload]);
  const mineTile = snapshot?.tiles.find((tile) => tile.id === mine);
  const proposal = snapshot?.tiles.find((tile) => tile.id === snapshot.proposed);
  const comparison: [string,Tile|undefined][] = [['团队推荐', proposal], ['我的选择', mineTile]];
  const submit = async (action: 'recommend' | 'apply' | 'undo') => {
    if (!snapshot || busy || (action !== 'undo' && !mineTile)) return;
    setBusy(true);
    notify('');
    try {
      const compare = { setId: snapshot.setId, revision: snapshot.revision, pickedId: mine };
      const recommend = action === 'recommend';
      const body = recommend
        ? { ...compare, shot: shotNumber }
        : action === 'undo'
          ? { shotNumber, undoReceipt: receipt }
          : { ...compare, shotNumber };
      const result = await fetch(base + (recommend ? 'review' : 'pick'), {
        method: recommend ? 'PATCH' : 'POST',
        headers: headers(),
        body: JSON.stringify(body),
      });
      const data = await result.json();
      if (!result.ok) {
        if (result.status === 409) {
          if (action === 'undo') remember('');
          refresh((n) => n + 1);
          notify('团队选择或分镜有变动。已保留我的选择，请核对后由制片人决定。');
        } else notify(data.error || '未确认结果，请刷新核对。');
        return;
      }
      if (recommend) {
        setSnapshot(data);
        notify('推荐已保存，当前分镜未改动。');
        return;
      }
      remember(action === 'apply' ? data.receipt : '');
      onPick(data.imageUrl || '');
      notify(action === 'apply' ? '已采用，关闭前可撤回。' : '已恢复上一张分镜。');
      refresh((n) => n + 1);
    } catch {
      notify('未确认结果，请刷新核对。');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="mb-4 rounded-xl border border-white/15 p-3 text-xs">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 text-left font-semibold"
        aria-expanded={open}
        disabled={busy}
        onClick={() => setOpen((v) => !v)}
      >
        核对已保存的候选<span className="text-xs opacity-70">{open ? '收起' : '展开'}</span>
      </button>
      {open && (
        <>
          <p className="mt-2 text-xs leading-relaxed opacity-75">
            只读取已保存的图。编辑可推荐，制片人决定最终分镜。
          </p>
          {message && (
            <p role="status" className="mt-2 break-words text-amber-300">
              {message}
            </p>
          )}
          {draft && !message && (
            <p className="mt-2 text-amber-300">
              分镜或推荐已更新。请核对后再决定。
            </p>
          )}
          {snapshot && (
            <div className="mt-3 space-y-3">
              {snapshot.current && (
                <figure className="flex items-center gap-2">
                  <img src={snapshot.current} alt="当前分镜" className="h-14 w-20 rounded object-contain" />
                  当前分镜
                </figure>
              )}
              <div className="grid grid-cols-2 gap-2">
                {comparison.map(([label, choice]) => {
                  return (
                    <figure key={label} className="min-w-0 rounded-lg bg-white/5 p-2">
                      <figcaption className="mb-1 font-medium">{label}</figcaption>
                      {choice ? (
                        <>
                          <img
                            src={choice.imageUrl}
                            alt={label}
                            className="aspect-video w-full rounded object-contain"
                          />
                          <div className="mt-1 break-words">{choice.variantLabel}</div>
                        </>
                      ) : (
                        <p className="py-4 opacity-60">尚未选择</p>
                      )}
                    </figure>
                  );
                })}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {snapshot.tiles.map((tile) => (
                  <button
                    type="button"
                    key={tile.id}
                    disabled={busy || !!receipt}
                    onClick={() => {
                      choose(tile.id);
                      notify('');
                    }}
                    aria-pressed={mine === tile.id}
                    className="min-w-0 rounded-lg border border-white/20 p-1 text-left aria-pressed:border-amber-300 aria-pressed:bg-amber-300/10"
                  >
                    <img src={tile.imageUrl} alt="" className="aspect-video w-full rounded object-contain" />
                    <span className="block break-words">{tile.variantLabel}</span>
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="cinema-btn disabled:opacity-40"
                  disabled={
                    busy || !mineTile || !!receipt || (!!proposal && !snapshot.owner) || proposal?.id === mine
                  }
                  onClick={() => submit('recommend')}
                >
                  提交推荐
                </button>
                {snapshot.owner && (
                  <button
                    type="button"
                    className="cinema-btn disabled:opacity-40"
                    disabled={busy || (!mineTile && !receipt)}
                    onClick={() => submit(receipt ? 'undo' : 'apply')}
                  >
                    {receipt ? '撤回本次采用' : '采用我的选择'}
                  </button>
                )}
              </div>
            </div>
          )}
          <button
            type="button"
            disabled={busy}
            className="mt-3 underline underline-offset-4 disabled:opacity-60"
            onClick={() => {
              notify('');
              refresh((n) => n + 1);
            }}
          >
            {busy ? '正在核对…' : '刷新本批'}
          </button>
        </>
      )}
    </section>
  );
}
