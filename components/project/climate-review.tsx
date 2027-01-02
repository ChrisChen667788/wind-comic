'use client';
import { useState, useEffect, useRef } from 'react';
import { getToken } from '@/lib/auth';
import {
  climateFields,
  climateChanges,
  currentCut,
  decisions,
  type ClimateSummary,
  type ClimateReview,
  type CutObservation,
} from '@/lib/climate-review';
const input = 'block w-full min-w-0 rounded-lg border border-white/15 bg-zinc-950 p-2 text-sm';
const button =
  'rounded-lg bg-white/5 px-3 py-2 text-sm text-amber-100 hover:bg-white/10 disabled:opacity-50 focus-visible:outline';
export function ClimatePanel({ projectId }: { projectId: string }) {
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
        <span>季节与光照衔接</span>
        <span className="text-xs text-white/60">
          {dirty ? '意见尚未保存' : open ? '收起' : '核对相邻镜头'}
        </span>
      </button>
      {(open || dirty) && (
        <div hidden={!open}>
          <ClimateDesk
            key={projectId}
            url={'/api/projects/' + encodeURIComponent(projectId) + '/climate-reviews'}
            dirty={dirty}
            change={change}
          />
        </div>
      )}
    </section>
  );
}
function ClimateDesk({
  url,
  dirty,
  change,
}: {
  url: string;
  dirty: boolean;
  change: (state: boolean) => void;
}) {
  const [summary, show] = useState<ClimateSummary>();
  const [index, select] = useState(0);
  const [message, status] = useState(''),
    [error, alert] = useState('');
  const [busy, wait] = useState(true);
  const req = useRef<AbortController | null>(null);
  async function load(draft?: ClimateReview) {
    req.current?.abort();
    const controller = new AbortController();
    req.current = controller;
    wait(true);
    alert('');
    status(draft ? '正在保存…' : '正在读取…');
    const token = getToken();
    try {
      const res = await fetch(url, {
        method: draft ? 'POST' : 'GET',
        credentials: 'same-origin',
        headers: {
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(draft ? { 'Content-Type': 'application/json' } : {}),
        },
        body: draft ? JSON.stringify(draft) : undefined,
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await res.json();
      if (controller.signal.aborted) return;
      if (!res.ok) {
        if ([401, 403, 404].includes(res.status)) {
          show(undefined);
          change(false);
        }
        alert(data.message || '暂时无法复核。');
        status('');
        return;
      }
      if (draft && summary) {
        const saved: ClimateReview = data;
        const boards = summary.boards.map((b) =>
          b.ref === saved.left.ref ? saved.left : b.ref === saved.right.ref ? saved.right : b,
        );
        show({ ...summary, boards, history: [saved, ...summary.history], revision: saved.revision });
        status('复核意见已保存。');
      } else {
        show(data);
        select(0);
        status('');
      }
      change(false);
    } catch {
      if (!controller.signal.aborted) {
        status('');
        alert('暂时无法复核，请重试。');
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
  const boards = summary?.boards ?? [];
  const left = boards[index],
    right = boards[index + 1];
  const recent = summary?.history.find(
    (x) => left && right && x.left.ref === left.ref && x.right.ref === right.ref,
  );
  const [reset, bump] = useState(0);
  return (
    <div className="mt-4 space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || dirty} className={button} onClick={() => load()}>
          刷新
        </button>
        {dirty && (
          <button
            type="button"
            disabled={busy}
            className={button}
            onClick={() => {
              bump(reset + 1);
              change(false);
              alert('');
              status('');
            }}
          >
            放弃本次修改
          </button>
        )}
        <span role="status">{message}</span>
      </div>
      {error && (
        <p role="alert" className="text-amber-100">
          {error}
        </p>
      )}
      {summary &&
        (boards.length < 2 ? (
          <p>至少需要两个有编号的分镜。</p>
        ) : (
          <>
            <label className="block">
              衔接位置
              <select
                className={input}
                disabled={busy || dirty}
                value={index}
                onChange={(e) => {
                  status('');
                  select(Number(e.target.value));
                }}
              >
                {boards.slice(1).map((b, i) => (
                  <option key={b.ref} value={i}>
                    镜头 {boards[i].shot} → 镜头 {b.shot}
                  </option>
                ))}
              </select>
            </label>
            {left.unavailable || right.unavailable ? (
              <p role="alert" className="text-amber-100">
                镜头 {[left, right].filter((b) => b.unavailable).map((b) => b.shot).join('、')} 的画面无法核对。请恢复本地文件后刷新。
              </p>
            ) : recent && currentCut(recent, left, right) ? (
              <p>
                上次意见 · {decisions[recent.decision]} · {recent.remark}
              </p>
            ) : (
              <p className="text-amber-100">此处待复核。旧意见只对应当时的分镜和观察记录。</p>
            )}
            <Review
              key={[left.shot, left.ref, right.shot, right.ref, summary.revision, reset].join(':')}
              left={left}
              right={right}
              editable={summary.editable && !left.unavailable && !right.unavailable}
              busy={busy}
              dirty={dirty}
              change={() => {
                status('');
                change(true);
              }}
              save={(v) => load({ ...v, revision: summary.revision })}
            />
          </>
        ))}
      {!!summary?.history.length && (
        <details>
          <summary className="cursor-pointer">历史意见（{summary.history.length}）</summary>
          <ol className="max-h-56 space-y-2 overflow-auto">
            {summary.history.map((h) => (
              <li className="break-words rounded-lg bg-white/5 p-2" key={h.revision}>
                <span className="block text-xs text-white/70">
                  记录 {h.revision} · 镜头 {h.left.shot} → {h.right.shot} · {decisions[h.decision]}
                </span>
                {h.remark}
                <span className="block text-xs text-white/70">
                  {climateChanges(h.left.values, h.right.values).changed.join('，')}
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}
function Review({
  left,
  right,
  editable,
  busy,
  change,
  dirty,
  save,
}: {
  left: CutObservation;
  right: CutObservation;
  editable: boolean;
  busy: boolean;
  change: () => void;
  dirty: boolean;
  save: (v: Omit<ClimateReview, 'revision'>) => void;
}) {
  const [pair, edit] = useState([left, right]);
  const [decision, decide] = useState<ClimateReview['decision']>('pending');
  const [remark, describe] = useState('');
  const { missing, changed } = climateChanges(pair[0].values, pair[1].values);
  const invalid =
    (decision === 'matched' && (missing.length > 0 || changed.length > 0)) ||
    (decision === 'intent' && !changed.length);
  return (
    <>
      <div className="grid min-w-0 grid-cols-2 gap-2">
        {pair.map((frame, i) => (
          <fieldset
            key={i}
            disabled={!editable || busy}
            className="min-w-0 space-y-1 rounded-lg bg-white/5 p-2"
          >
            <legend>镜头 {frame.shot}</legend>
            {climateFields.map(([key, label, options]) => (
              <label key={key} className="block text-xs text-white/80">
                {label}
                <select
                  aria-label={'镜头 ' + frame.shot + ' ' + label}
                  className={input}
                  value={frame.values[key]}
                  onChange={(e) => {
                    const value = e.target.value;
                    edit(pair.map((b, n) => (n === i ? { ...b, values: { ...b.values, [key]: value } } : b)));
                    change();
                  }}
                >
                  <option value="">未标记</option>
                  {options.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
      <div aria-live="polite" className="text-xs leading-5">
        {changed.length > 0 && <p className="text-amber-100">{changed.join('，')}</p>}
        {missing.length > 0 && <p>待补充 · {missing.join('、')}</p>}
        {!changed.length && !missing.length && <p>五项观察记录一致。</p>}
      </div>
      {editable && (
        <>
          <label className="block">
            复核结论
            <select
              className={input}
              disabled={busy}
              value={decision}
              onChange={(e) => {
                decide(e.target.value as ClimateReview['decision']);
                change();
              }}
            >
              {Object.entries(decisions).map(([k, v]) => (
                <option
                  key={k}
                  value={k}
                  disabled={
                    (k === 'matched' && !!(missing.length || changed.length)) ||
                    (k === 'intent' && !changed.length)
                  }
                >
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            复核理由
            <input
              className={input}
              maxLength={180}
              placeholder="例如，跨季节蒙太奇，保留冬夏反差"
              value={remark}
              disabled={busy}
              onChange={(e) => {
                describe(e.target.value);
                change();
              }}
            />
          </label>
          {invalid && <p>观察项已更改，请重新选择复核结论。</p>}
          <button
            className={button}
            type="button"
            disabled={busy || !dirty || invalid || !remark.trim()}
            onClick={() => save({ left: pair[0], right: pair[1], decision, remark })}
          >
            保存意见
          </button>
        </>
      )}
    </>
  );
}
