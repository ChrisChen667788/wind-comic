'use client';
import { useState, useEffect, useRef, type FormEvent } from 'react';
import { getToken } from '@/lib/auth';
import { stateLabels, useLabels, rightsUses, type RightsUse } from '@/lib/asset-rights';
import {
  permitLabels,
  permitTiming,
  type PermitRow,
  type PermitReport,
  type PermitSpec,
} from '@/lib/filming-permits';
const field = 'mt-1 block w-full min-w-0 rounded-lg border border-white/15 bg-zinc-950 p-2 text-sm';
const action =
  'rounded-lg bg-white/10 px-3 py-2 text-xs text-amber-100 hover:bg-white/15 disabled:opacity-40';
export function FilmingPermits({ projectId }: { projectId: string }) {
  const [open, toggle] = useState(false);
  const [editing, edit] = useState(false);
  return (
    <section className="cinema-card min-w-0 p-4">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 text-left"
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <span>文旅素材授权期</span>
        <span className="text-xs text-white/60">
          {editing ? '许可尚未保存' : open ? '收起' : '核对拍摄与发布范围'}
        </span>
      </button>
      {(open || editing) && (
        <div hidden={!open}>
          <Permits
            key={projectId}
            url={'/api/projects/' + encodeURIComponent(projectId) + '/filming-permits'}
            editing={editing}
            edit={edit}
          />
        </div>
      )}
    </section>
  );
}
function Permits({ url, editing, edit }: { url: string; editing: boolean; edit: (v: boolean) => void }) {
  const [report, show] = useState<PermitReport>();
  const [purpose, scope] = useState<RightsUse>('public');
  const [mode, filter] = useState('all');
  const [state, choose] = useState('all');
  const [days, windowDays] = useState(30);
  const [selected, pick] = useState<PermitRow>();
  const [status, change] = useState<PermitSpec['status']>('pending');
  const [message, notice] = useState(''),
    [error, alert] = useState(''),
    [busy, wait] = useState(true);
  const req = useRef<AbortController | null>(null);
  async function load(use: RightsUse, body?: object) {
    req.current?.abort();
    const c = new AbortController();
    req.current = c;
    wait(true);
    alert('');
    notice(body ? '正在登记…' : '正在核对…');
    const token = getToken(),
      auth: Record<string, string> = token ? { Authorization: 'Bearer ' + token } : {};
    let committed = false;
    try {
      if (body) {
        const r = await fetch(url, {
          method: 'PATCH',
          headers: { ...auth, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: c.signal,
        });
        if (!r.ok) throw new Error((await r.json()).message);
        committed = true;
        edit(false);
        pick(undefined);
      }
      const res = await fetch(url + '?purpose=' + use, {
        headers: auth,
        cache: 'no-store',
        signal: c.signal,
      });
      const data = await res.json();
      if (c.signal.aborted) return;
      if (!res.ok) {
        show(undefined);
        throw new Error(data.message);
      }
      show(data);
      notice(committed ? '许可已保存。' : '');
    } catch (e) {
      if (!c.signal.aborted) {
        if (committed) show(undefined);
        alert(
          committed ? '已登记，但未能重新核对，请刷新。' : e instanceof Error ? e.message : '暂时无法核对。',
        );
        notice('');
      }
    } finally {
      if (req.current === c) {
        wait(false);
        req.current = null;
      }
    }
  }
  useEffect(() => {
    show(undefined);
    void load(purpose);
    return () => req.current?.abort();
  }, [url, purpose]);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selected || busy) return;
    const { ref, revision, permitRevision, fingerprint } = selected;
    const f = new FormData(e.currentTarget);
    void load(purpose, {
      ref,
      revision,
      permitRevision,
      fingerprint,
      status,
      expires: status === 'allowed' ? f.get('expires') : '',
      record: f.get('record'),
    });
  }
  const items = report?.rows.map((row) => ({ row, ...permitTiming(row, report.today, days) })) ?? [];
  const shown = items.filter(
    (x) =>
      (state === 'all' || state === x.row.permit) &&
      (mode === 'all' || (mode === 'due' ? x.due : mode === 'blocked' ? x.blocked : !x.blocked)),
  );
  const name = (r: PermitRow) =>
    (r.shot ? '镜头 ' + r.shot : '项目素材') + ' · ' + r.name + ' · v' + r.version + ' · 附件 ' + r.slot;
  return (
    <div className="mt-4 space-y-3 text-sm">
      <p className="text-xs leading-5 text-white/70">
        素材授权和拍摄许可分别核对。这里只提示风险，不会自动批准发布。制片人可登记许可。
      </p>
      <fieldset disabled={busy || editing} className="grid min-w-0 grid-cols-2 gap-2 md:grid-cols-4">
        <label className="min-w-0">
          发布范围
          <select className={field} value={purpose} onChange={(e) => scope(e.target.value as RightsUse)}>
            {rightsUses.map((u) => (
              <option key={u} value={u}>
                {useLabels[u]}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0">
          拍摄许可
          <select className={field} value={state} onChange={(e) => choose(e.target.value)}>
            <option value="all">全部许可</option>
            {Object.entries(permitLabels).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0">
          复核范围
          <select className={field} value={mode} onChange={(e) => filter(e.target.value)}>
            <option value="all">全部</option>
            <option value="due">即将到期</option>
            <option value="blocked">需处理</option>
            <option value="clear">两项有效</option>
          </select>
        </label>
        <label className="min-w-0">
          临期提醒
          <select className={field} value={days} onChange={(e) => windowDays(Number(e.target.value))}>
            {[7, 30, 90].map((n) => (
              <option key={n} value={n}>
                {n} 天内
              </option>
            ))}
          </select>
        </label>
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={action} disabled={editing || busy} onClick={() => load(purpose)}>
          刷新
        </button>
        <span role="status">{message}</span>
      </div>
      {error && <p role="alert">{error}</p>}
      {report && (
        <>
          <p className="text-xs text-white/70">
            {report.today} UTC · 匹配 {shown.length} / {items.length} 份
          </p>
          {editing && selected ? (
            <form className="space-y-3 rounded-lg bg-white/5 p-3" onSubmit={submit}>
              <p>{name(selected)}</p>
              <label className="block">
                许可结论
                <select
                  disabled={busy}
                  className={field}
                  value={status}
                  onChange={(e) => change(e.target.value as PermitSpec['status'])}
                >
                  {(['pending', 'allowed', 'exempt', 'denied'] as const).map((k) => (
                    <option key={k} value={k}>
                      {permitLabels[k]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                档案编号或核对依据
                <input
                  className={field}
                  required
                  disabled={busy}
                  name="record"
                  maxLength={120}
                  defaultValue={selected.record}
                />
              </label>
              {status === 'allowed' && (
                <label className="block">
                  拍摄有效期至（含当日，留空表示无到期日）
                  <input
                    type="date"
                    disabled={busy}
                    className={field}
                    name="expires"
                    defaultValue={selected.deadline}
                  />
                </label>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy} className={action}>
                  保存许可
                </button>
                <button
                  type="button"
                  className={action}
                  disabled={busy}
                  onClick={() => {
                    edit(false);
                    pick(undefined);
                    alert('');
                  }}
                >
                  取消
                </button>
              </div>
            </form>
          ) : (
            <>
              {!shown.length && <p>没有符合筛选条件的图像或视频。</p>}
              <div className="grid max-h-96 gap-2 overflow-auto sm:grid-cols-2">
                {shown.map(({ row: r, due, remaining, blocked }) => (
                  <article
                    key={r.ref}
                    className="min-w-0 space-y-2 break-words rounded-xl border border-white/10 bg-white/5 p-3"
                  >
                    <h4>{name(r)}</h4>
                    <p>
                      发布 · {stateLabels[r.state]} {r.scope && useLabels[r.scope]} {r.expires}
                    </p>
                    <p>
                      拍摄 · {permitLabels[r.permit]} {r.deadline}
                    </p>
                    {r.record && <p className="text-xs">{r.record}</p>}
                    {due && (
                      <p className="text-amber-100">
                        {remaining === 0 ? '今天到期' : '距到期 ' + remaining + ' 天'}
                      </p>
                    )}
                    {blocked && (
                      <p className="text-amber-100">
                        需处理 · 请核对{r.state !== 'ok' ? '素材授权' : '拍摄许可'}
                      </p>
                    )}
                    {report.editable && r.state !== 'changed' && (
                      <button
                        type="button"
                        className={action}
                        onClick={() => {
                          pick(r);
                          edit(true);
                          change(
                            r.permit === 'expired' ? 'allowed' : r.permit === 'stale' ? 'pending' : r.permit,
                          );
                          notice('');
                        }}
                      >
                        登记许可
                      </button>
                    )}
                  </article>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
