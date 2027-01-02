'use client';
import { useState, useEffect, useRef, type FormEvent } from 'react';
import { getToken } from '@/lib/auth';
import { citationStates, citationState, type Citation, type EvidenceIndex } from '@/lib/historical-sources';
const field = 'mt-1 block w-full min-w-0 rounded-lg border border-white/15 bg-zinc-950 p-2 text-sm';
const action =
  'rounded-lg bg-white/5 px-3 py-2 text-sm text-amber-100 hover:bg-white/10 disabled:opacity-50 focus-visible:outline';
export function HistoricalSources({ projectId }: { projectId: string }) {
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
        <span>史料引用索引</span>
        <span className="text-xs text-white/60">
          {editing ? '正在编辑' : open ? '收起' : '按年代核对旁白和复原片段'}
        </span>
      </button>
      {(open || editing) && (
        <div hidden={!open}>
          <Index
            key={projectId}
            url={'/api/projects/' + encodeURIComponent(projectId) + '/historical-sources'}
            editing={editing}
            edit={edit}
          />
        </div>
      )}
    </section>
  );
}
function Index({ url, editing, edit }: { url: string; editing: boolean; edit: (v: boolean) => void }) {
  const [data, show] = useState<EvidenceIndex>();
  const [selected, pick] = useState<Citation>();
  const [q, search] = useState(''),
    [pending, only] = useState(false);
  const [busy, wait] = useState(true),
    [error, report] = useState(''),
    [notice, status] = useState('');
  const req = useRef<AbortController | null>(null);
  async function load(body?: object) {
    req.current?.abort();
    const controller = new AbortController();
    req.current = controller;
    wait(true);
    report('');
    status(body ? '正在保存…' : '正在比对来源…');
    const token = getToken();
    try {
      const response = await fetch(url, {
        method: body ? 'PATCH' : 'GET',
        headers: {
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
        cache: 'no-store',
      });
      const result = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        if ([401, 403, 404].includes(response.status)) {
          show(undefined);
          edit(false);
          pick(undefined);
        }
        report(result.message || '请稍后再试。');
        status('');
        return;
      }
      if (data && body) {
        show({ ...data, citations: [result, ...data.citations.filter((x) => x.id !== result.id)] });
        search('');
        only(false);
        edit(false);
        pick(undefined);
        status('已保存引用。');
      } else {
        show(result);
        status('');
      }
    } catch {
      if (!controller.signal.aborted) {
        report('暂时无法核对，请稍后重试。');
        status('');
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
  function begin(row?: Citation) {
    pick(row);
    edit(true);
    report('');
    status('');
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!data || busy) return;
    const v = new FormData(e.currentTarget);
    const location = v.get('location');
    void load({
      location,
      placeRevision: data.places.find((p) => p.location === location)?.revision,
      target: v.get('target'),
      era: v.get('era'),
      source: v.get('source'),
      locator: v.get('locator'),
      verified: v.get('verified') === 'on',
      revision: selected?.revision ?? 0,
      id: selected?.id,
    });
  }
  const title = (id: string) => data?.places.find((x) => x.location === id)?.title ?? '景点资料缺失';
  const matches = data?.citations.filter(
    (row) =>
      (!pending || citationState(row, data) !== 'checked') &&
      [title(row.location), row.era, row.source, row.locator]
        .join(' ')
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  return (
    <div className="mt-4 space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={action} onClick={() => load()} disabled={busy || editing}>
          刷新
        </button>
        {data?.editable && (
          <button
            type="button"
            className={action}
            onClick={() => begin()}
            disabled={busy || editing || !data.places.length || !data.targets.length}
          >
            新增引用
          </button>
        )}
        <span role="status">{notice}</span>
      </div>
      {error && (
        <p role="alert" className="text-amber-100">
          {error}
        </p>
      )}
      {data && (
        <>
          {(!data.places.length || !data.targets.length) && (
            <p>请先登记景点资料，准备主稿旁白，或将本地素材标为历史复原。</p>
          )}
          {editing && (
            <form className="space-y-3 rounded-lg bg-white/5 p-3" onSubmit={submit}>
              <label className="block">
                地标
                <select required name="location" className={field} defaultValue={selected?.location ?? ''}>
                  <option value="">选择景点</option>
                  {data.places.map((p) => (
                    <option value={p.location} key={p.location}>
                      {p.title} · v{p.revision}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                引用对象
                <select name="target" required className={field} defaultValue={selected?.target ?? ''}>
                  <option value="">选择当前旁白或复原素材</option>
                  {data.targets.map((t) => (
                    <option value={t.binding} key={t.binding}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                年代
                <input
                  className={field}
                  name="era"
                  maxLength={64}
                  required
                  defaultValue={selected?.era}
                  placeholder="如，清代"
                />
              </label>
              <label className="block">
                史料出处
                <input
                  className={field}
                  name="source"
                  required
                  maxLength={140}
                  defaultValue={selected?.source}
                  placeholder="书名、档案或馆藏"
                />
              </label>
              <label className="block">
                页码或档号
                <input
                  className={field}
                  name="locator"
                  required
                  maxLength={140}
                  defaultValue={selected?.locator}
                  placeholder="卷三 第十页"
                />
              </label>
              {data.canVerify ? (
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="verified" />
                  已人工核实当前引用
                </label>
              ) : (
                <p>修改后由制片人重新确认。</p>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy} className={action}>
                  保存引用
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className={action}
                  onClick={() => {
                    edit(false);
                    pick(undefined);
                    report('');
                  }}
                >
                  取消
                </button>
              </div>
            </form>
          )}
          {!editing && (
            <>
              <input
                className={field}
                type="search"
                aria-label="检索史料"
                placeholder="按地标、年代、出处或档号查找"
                value={q}
                onChange={(e) => search(e.target.value)}
              />
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={pending} onChange={(e) => only(e.target.checked)} />
                只看未核实和待复核
              </label>
              {!matches?.length && <p>没有符合条件的史料记录。</p>}
              <div className="grid max-h-96 gap-2 overflow-auto sm:grid-cols-2">
                {matches?.map((row) => {
                  const state = citationState(row, data);
                  const target = data.targets.find((x) => x.binding === row.target);
                  return (
                    <article
                      key={row.id}
                      className="min-w-0 space-y-2 break-words rounded-xl border border-white/10 bg-white/5 p-3"
                    >
                      <h4>
                        {title(row.location)} · {row.era}
                      </h4>
                      <p>
                        {row.source} · {row.locator}
                      </p>
                      <p className="text-xs text-white/75">
                        {target?.label ??
                          '原镜头 ' +
                            row.shot +
                            ' · ' +
                            (row.kind === 'line' ? '旁白' : '历史复原') +
                            ' 已变更'}
                      </p>
                      <p className={state === 'checked' ? 'text-emerald-200' : 'text-amber-100'}>
                        {citationStates[state]}
                      </p>
                      {data.editable && (
                        <button
                          type="button"
                          className={action}
                          disabled={busy || !data.targets.length || !data.places.length}
                          onClick={() => begin(row)}
                        >
                          复核引用
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
