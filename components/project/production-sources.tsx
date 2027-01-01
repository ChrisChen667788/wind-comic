'use client';
import { useState, useEffect, useRef } from 'react';
import type { BrandKit } from '@/lib/brand-kits';
import {
  productionMethods,
  completeSources,
  maxProductionEntries,
  type ProductionReport,
  type ProductionEntry,
} from '@/lib/production-sources';

const field = 'block w-full min-w-0 rounded-md border border-white/15 bg-zinc-900 p-2 text-sm';
const btn = 'rounded-md border border-white/20 px-3 py-2 hover:bg-white/10 disabled:opacity-50';
const line = (s: ProductionReport['sources'][number]) =>
  (s.shot ? '镜 ' + s.shot + ' · ' : '') + s.name + ' · 附件 ' + s.slot + ' · ' + s.code.slice(0, 8);
export function ProductionSources({ kit, projectId }: { kit: BrandKit; projectId: string }) {
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/brand-kits/' + kit.id + '/sources';
  const [open, expand] = useState(false),
    [report, show] = useState<ProductionReport>(),
    [note, say] = useState(''),
    [busy, wait] = useState(false);
  const [shot, pick] = useState(0),
    [method, label] = useState<ProductionEntry['method']>('capture'),
    [code, choose] = useState(''),
    [query, find] = useState('');
  const [rows, edit] = useState<ProductionEntry[]>([]),
    [attest, review] = useState(false);
  const job = useRef<AbortController | null>(null);
  async function run(action: 'load' | 'save' | 'approve' | 'withdraw' | 'export') {
    if (job.current) return;
    const ac = new AbortController();
    job.current = ac;
    wait(true);
    say('');
    const read = async (options: RequestInit = {}) => {
      const res = await fetch(url, { signal: ac.signal, cache: 'no-store', ...options });
      const data = await res.json();
      if (ac.signal.aborted || !res.ok) throw Error(data?.message || '无法核对本款成片。');
      return data;
    };
    try {
      if (action !== 'load' && report) {
        const reply = await read({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action,
            attest: action === 'approve' && attest,
            kitId: kit.id,
            revision: report.revision,
            stamp: report.stamp,
            ...(action === 'save' ? { entries: rows } : {}),
          }),
        });
        if (action === 'export') {
          if (reply.format !== 'wind-comic.production-sources/1' || reply.revision !== report.revision)
            throw Error('说明有变，请刷新。');
          const href = URL.createObjectURL(
            new Blob([JSON.stringify(reply, null, 2)], { type: 'application/json' }),
          );
          const a = document.createElement('a');
          a.href = href;
          a.download = 'production-sources-' + reply.revision + '.json';
          a.click();
          setTimeout(() => URL.revokeObjectURL(href), 30000);
          say('已请求下载逐镜说明。');
          return;
        }
      }
      const state: ProductionReport = await read();
      if (state.kitId !== kit.id || state.kitRevision !== kit.revision)
        throw Error('商品版本有变化，请重新选择。');
      show(state);
      edit(state.entries);
      pick(state.boards[0] || 0);
      choose('');
      review(false);
      if (action !== 'load')
        say(
          action === 'approve'
            ? '已批准说明。'
            : action === 'withdraw'
              ? '已撤回说明。'
              : '已保存本轮来源，请逐镜核对。',
        );
    } catch (e) {
      if (!ac.signal.aborted) {
        show(undefined);
        say(e instanceof Error ? e.message : '请刷新重试。');
      }
    } finally {
      if (job.current === ac) {
        job.current = null;
        wait(false);
      }
    }
  }
  useEffect(() => {
    if (!open) return;
    void run('load');
    return () => {
      job.current?.abort();
      job.current = null;
    };
  }, [open, url]);
  const dirty = !!report && JSON.stringify(report.entries) !== JSON.stringify(rows);
  const available = report?.sources.find((s) => s.code === query.trim().toLowerCase());
  const source = (key: string) => report?.sources.find((s) => s.code === key);
  const editable = report?.canDecide && !report.approved;
  return (
    <details
      className="mt-3 min-w-0 text-xs leading-relaxed [overflow-wrap:anywhere]"
      onToggle={(e) => {
        if (e.currentTarget === e.target) {
          const on = e.currentTarget.open;
          expand(on);
          if (!on) {
            show(undefined);
            wait(false);
            find('');
            say('');
          }
        }
      }}
    >
      <summary className="cursor-pointer py-2 font-medium">混合制作说明 · {kit.product}</summary>
      <div className="min-w-0 rounded-xl border border-white/15 p-3 space-y-2">
        <p>
          按当前分镜登记实际制作方式。同一镜可登记多种来源。制片人逐镜核对后导出。只列本项目已登记商用授权的本地视觉素材。
        </p>
        <button className={btn} type="button" disabled={busy} onClick={() => run('load')}>
          {dirty ? '放弃修改并刷新' : '刷新说明'}
        </button>
        {busy && <p role="status">正在核对成片和原件…</p>}
        {report && (
          <fieldset disabled={busy} className="space-y-2 min-w-0">
            <p>
              已标注 {report.boards.filter((s) => rows.some((e) => e.shot === s && source(e.code))).length} /{' '}
              {report.boards.length} 镜 · {report.approved ? '已批准' : '待核对'} · {report.pending}{' '}
              项授权待核
            </p>
            {!report.boards.length && <p>请先建立带镜号的分镜。</p>}
            {report.stale && (
              <p role="alert">成片、分镜或原件有变，原说明已失效。请移除失效记录，重新核对并保存。</p>
            )}
            {editable && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <label>
                    分镜
                    <select className={field} value={shot} onChange={(e) => pick(Number(e.target.value))}>
                      {report.boards.map((s) => (
                        <option key={s} value={s}>
                          第 {s} 镜{rows.some((r) => r.shot === s) ? '' : ' · 待补'}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    制作方式
                    <select
                      className={field}
                      value={method}
                      onChange={(e) => label(e.target.value as ProductionEntry['method'])}
                    >
                      {Object.entries(productionMethods).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="block">
                  原素材
                  <select className={field} value={code} onChange={(e) => choose(e.target.value)}>
                    <option value="">请选择原件</option>
                    {report.sources.map((s) => (
                      <option key={s.code} value={s.code}>
                        {line(s)}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className={btn}
                  disabled={
                    !shot ||
                    !code ||
                    rows.length >= maxProductionEntries ||
                    rows.some((r) => r.shot === shot && r.method === method && r.code === code)
                  }
                  onClick={() => {
                    edit([...rows, { shot, method, code }]);
                    review(false);
                  }}
                >
                  添加来源
                </button>
              </>
            )}
            {rows.map((r, i) => {
              const s = source(r.code);
              return (
                <div className="border-t border-white/15 pt-1" key={i}>
                  <strong>
                    第 {r.shot} 镜 · {productionMethods[r.method]}
                  </strong>
                  <p>
                    {s && report.boards.includes(r.shot) ? line(s) : '已失效，请移除'} · {r.code}
                  </p>
                  {editable && (
                    <button
                      className={btn}
                      type="button"
                      onClick={() => {
                        edit(rows.filter((x) => x !== r));
                        review(false);
                      }}
                    >
                      移除此项
                    </button>
                  )}
                </div>
              );
            })}
            <div className="flex flex-wrap items-center gap-2">
              {editable && (
                <>
                  <button
                    className={btn}
                    type="button"
                    disabled={
                      (!dirty && !report.stale) ||
                      rows.some((r) => !source(r.code) || !report.boards.includes(r.shot))
                    }
                    onClick={() => run('save')}
                  >
                    保存逐镜来源
                  </button>
                  {!dirty && !report.stale && completeSources(report, rows) && (
                    <>
                      <label>
                        <input type="checkbox" checked={attest} onChange={(e) => review(e.target.checked)} />{' '}
                        我已对照当前成片和原件核实各镜
                      </label>
                      <button type="button" className={btn} disabled={!attest} onClick={() => run('approve')}>
                        批准说明
                      </button>
                    </>
                  )}
                </>
              )}
              {report.approved && (
                <>
                  <button type="button" className={btn} onClick={() => run('export')}>
                    下载逐镜说明
                  </button>
                  {report.canDecide && (
                    <button type="button" className={btn} onClick={() => run('withdraw')}>
                      撤回说明
                    </button>
                  )}
                </>
              )}
            </div>
            <label className="block">
              用交付说明中的编号回查素材
              <input className={field} value={query} maxLength={24} onChange={(e) => find(e.target.value)} />
            </label>
            {query && (
              <p role="status">
                {available ? '当前原件 · ' + line(available) : '此编号在本商品当前版本不可用。'}
              </p>
            )}
          </fieldset>
        )}
        {note && <p role="status">{note}</p>}
        <p>交付说明只含成片摘要、修订号、镜号、制作方式和回查编号。内部素材名与地址不会导出。</p>
      </div>
    </details>
  );
}
