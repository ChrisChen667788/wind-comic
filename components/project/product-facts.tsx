'use client';
import { useState, useEffect } from 'react';
import { brandLink, type BrandKit } from '@/lib/brand-kits';
import { type RightsRow, stateLabels } from '@/lib/asset-rights';
import { type FactSheet, type FactView, factKinds, factStatus, factLine } from '@/lib/product-facts';

const button = 'rounded-md border border-white/20 px-3 py-2 text-xs disabled:opacity-50 hover:bg-white/10';
const field =
  'mt-1 block w-full min-w-0 rounded border border-white/15 bg-[var(--cinema-surface-2)] p-2 text-sm';
export function ProductFacts({
  projectId,
  kit,
  assets,
}: {
  projectId: string;
  kit: BrandKit;
  assets: RightsRow[];
}) {
  const endpoint =
    '/api/projects/' +
    encodeURIComponent(projectId) +
    '/brand-kits/' +
    kit.id +
    '/facts?revision=' +
    kit.revision;
  const [open, setOpen] = useState(false),
    [epoch, reload] = useState(0),
    [busy, setBusy] = useState(false);
  const [report, setReport] = useState<FactSheet>();
  const [message, say] = useState('');
  const [selected, edit] = useState('');
  useEffect(() => {
    if (!open) return;
    const cancel = new AbortController();
    void fetch(endpoint, { signal: cancel.signal, cache: 'no-store' })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw Error(data.message || '请刷新品牌资料。');
        if (!cancel.signal.aborted) setReport(data);
      })
      .catch((e) => {
        if (!cancel.signal.aborted) say(e instanceof Error ? e.message : '请刷新。');
      });
    return () => cancel.abort();
  }, [endpoint, open, epoch]);
  function reset(note = '') {
    edit('');
    setReport(undefined);
    say(note);
    reload((v) => v + 1);
  }
  async function send(
    action: 'approve' | 'withdraw' | 'remove' | 'save',
    id?: string,
    values?: Record<string, unknown>,
  ) {
    if (!report || busy) return;
    setBusy(true);
    say('');
    try {
      const res = await fetch(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...values,
          action,
          id,
          revision: report.revision,
          kitRevision: kit.revision,
        }),
      });
      if (!res.ok) {
        say((await res.json()).message || '保存失败。');
        return;
      }
      const approvedKind = report.rows.find((r) => r.id === id)?.kind;
      const layer = approvedKind === 'price' || approvedKind === 'caption';
      reset(
        action === 'save'
          ? '已存为待核对条目。'
          : action === 'withdraw'
            ? layer
              ? '已撤回，不能再生成此图层。'
              : '已撤回，下次生成发布包时移除此条。'
            : action === 'approve'
              ? layer
                ? '已批准，可在「批量换价签与文案」中选用。'
                : '已批准进入本款发布包。'
              : '已移除。',
      );
    } catch {
      say('结果未确认，请刷新核对。');
    } finally {
      setBusy(false);
    }
  }
  const current = report?.rows.find((r) => r.id === selected);
  const source = (r: FactView) =>
    assets.find(
      (a) =>
        a.ref === r.proof?.ref && a.fingerprint === r.proof.fingerprint && a.revision === r.proof.revision,
    );
  return (
    <details
      className="min-w-0 border-t border-white/15 pt-3"
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        if (!e.currentTarget.open) reset();
      }}
    >
      <summary className="cursor-pointer text-sm font-semibold">商品事实表 · {kit.product}</summary>
      <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 text-xs">
        <p className="text-[var(--cinema-text-2)]">
          第 {kit.revision} 版 ·
          仅制片人批准的完整条目可进入发布包。请核实凭据支持当前说法。凭据不会放入发布包。价签和文案图层需在「批量换价签与文案」单独选用。
        </p>
        <button type="button" className={button} disabled={busy} onClick={() => reset()}>
          刷新条目
        </button>
        {message && (
          <p role="status" className="text-amber-300">
            {message}
          </p>
        )}
        {!report && !message && <span>正在核对…</span>}
        {report?.rows.length === 0 && (
          <p>{report.editable ? '还没有记录。先登记参数、范围、卖点或图层。' : '尚无已批准条目。'}</p>
        )}
        {report?.rows.map((r) => (
          <article
            key={r.id}
            className="grid min-w-0 grid-cols-1 gap-2 rounded-lg border border-white/10 p-3"
          >
            <div className="flex flex-wrap justify-between gap-1">
              <strong>{factKinds[r.kind]}</strong>
              <span className={r.status === 'approved' ? 'text-emerald-300' : 'text-amber-300'}>
                {factStatus[r.status]}
              </span>
            </div>
            <p className="break-words text-sm">{factLine(r)}</p>
            {r.approvedAt && <span>制片人已批准 · {r.approvedAt.slice(0, 10)}</span>}
            {r.proof && (
              <p className="break-words">
                凭据 · {source(r)?.name || '请重选原件'} · {r.proof.ref.slice(0, 6)}
              </p>
            )}
            {report.editable && (
              <div className="flex flex-wrap gap-2">
                {(!r.locked || report.canApprove) && (
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => {
                      edit(r.id);
                      say('');
                    }}
                  >
                    修改
                  </button>
                )}
                {report.canApprove && r.status === 'pending' && (
                  <button
                    type="button"
                    className={button + ' bg-emerald-950'}
                    disabled={busy}
                    onClick={() => send('approve', r.id)}
                  >
                    {r.kind === 'price' || r.kind === 'caption' ? '批准图层' : '批准进入发布包'}
                  </button>
                )}
                {report.canApprove && r.locked && (
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => send('withdraw', r.id)}
                  >
                    撤回批准
                  </button>
                )}
                {report.canApprove && !r.locked && (
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm('从本款商品移除此条记录？')) void send('remove', r.id);
                    }}
                  >
                    移除
                  </button>
                )}
              </div>
            )}
          </article>
        ))}
        {report?.editable && (
          <form
            key={selected}
            className="grid min-w-0 grid-cols-1 gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              const row = assets.find((r) => r.ref === values.get('proof'));
              void send('save', current?.id, {
                kind: values.get('kind'),
                text: values.get('text'),
                scope: values.get('scope'),
                proof: row && brandLink(row),
              });
            }}
          >
            <strong>{current ? '修改后需重新批准' : '新增条目'}</strong>
            <label>
              类型
              <select name="kind" className={field} defaultValue={current?.kind || 'parameter'}>
                {Object.entries(factKinds).map(([key, v]) => (
                  <option key={key} value={key}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              事实内容
              <input className={field} name="text" maxLength={120} required defaultValue={current?.text} />
            </label>
            <label>
              适用条件
              <input
                className={field}
                name="scope"
                maxLength={64}
                required
                defaultValue={current?.scope}
                placeholder="例如，仅适用于 330 毫升装"
              />
            </label>
            <label>
              来源凭据
              <select className={field} name="proof" defaultValue={current ? source(current)?.ref || '' : ''}>
                <option value="">待补充</option>
                {assets.map((a) => (
                  <option key={a.ref} value={a.ref}>
                    {a.name} · {a.ref.slice(0, 6)} ·{' '}
                    {a.state === 'limited' ? '内部核对' : stateLabels[a.state]}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <button disabled={busy} type="submit" className={button}>
                保存待核条目
              </button>
              {current && (
                <button disabled={busy} type="button" className={button} onClick={() => edit('')}>
                  取消修改
                </button>
              )}
            </div>
          </form>
        )}
      </div>
    </details>
  );
}
