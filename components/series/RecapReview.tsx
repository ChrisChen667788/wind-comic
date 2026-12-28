'use client';
import { useState } from 'react';
import { assembleRecap, type RecapView } from '@/lib/recap-review';

export function RecapReview({ seriesId, auth }: { seriesId: string; auth: () => Record<string, string> }) {
  const [view, setView] = useState<RecapView>();
  const [keep, setKeep] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const preview = view && (editing ? assembleRecap(view.excerpts, keep) : view.automatic);
  async function send(project = view?.project, chosen?: string[] | null) {
    if (busy) return;
    if (
      chosen === undefined &&
      editing &&
      JSON.stringify(keep) !== JSON.stringify(view?.chosen ?? []) &&
      !window.confirm('放弃未保存的选择并读取最新资料？')
    )
      return;
    setBusy(true);
    setError(false);
    setMessage('');
    try {
      const path = '/api/series/' + encodeURIComponent(seriesId) + '/recap';
      const r = await fetch(
        path + (chosen === undefined && project ? '?project=' + encodeURIComponent(project) : ''),
        {
          method: chosen === undefined ? 'GET' : 'PATCH',
          cache: 'no-store',
          headers: { ...auth(), 'Content-Type': 'application/json' },
          body:
            chosen === undefined ? undefined : JSON.stringify({ project, revision: view?.revision, chosen }),
        },
      );
      const result = await r.json();
      if (!r.ok) {
        setMessage(result.error || '请重试。');
        setError(true);
        return;
      }
      if (!Array.isArray(result?.episodes) || !Array.isArray(result?.excerpts)) throw Error();
      setView(result);
      setKeep(result.chosen ?? []);
      setEditing(result.chosen !== null);
      setPreviewOpen(false);
      setMessage(
        chosen === undefined
          ? '已读取当前原文。'
          : chosen === null
            ? '已恢复自动提要。'
            : '已保存本集审核结果。',
      );
    } catch {
      setError(true);
      setMessage('无法核实结果，请重新读取。');
    } finally {
      setBusy(false);
    }
  }
  const button =
    'rounded border border-cyan-300/40 px-3 py-2 text-cyan-200 hover:bg-cyan-500/10 disabled:opacity-40';
  return (
    <details
      className="mb-5 rounded-xl border border-white/10 p-4 text-xs leading-relaxed text-gray-300"
      onToggle={(e) => {
        if (e.currentTarget.open && !view) void send();
      }}
    >
      <summary className="cursor-pointer text-sm text-cyan-200">前情提要审核</summary>
      <p className="mt-2">
        只取目标集之前的大纲。勾选要保留的原文，保存后下次整季生成会使用这份提要。原文里提前写出的反转，请手动去掉。
      </p>
      <div className="my-2 flex flex-wrap items-center justify-between gap-2">
        <span role="status" className={error ? 'text-amber-300' : ''}>
          {busy ? '处理中…' : message}
        </span>
        <button type="button" disabled={busy} className="underline" onClick={() => void send()}>
          重新读取
        </button>
      </div>
      {view && (
        <fieldset className="min-w-0 space-y-3" disabled={busy}>
          <div className="flex flex-wrap items-center gap-3">
            <label>
              目标集{' '}
              <select
                className="rounded bg-zinc-900 p-2 text-white"
                value={view.project}
                onChange={(e) => void send(e.target.value)}
              >
                {view.episodes.map((e) => (
                  <option key={e.project} value={e.project}>
                    第 {e.number} 集
                  </option>
                ))}
              </select>
            </label>
            <span>
              {view.stale
                ? '需要复核'
                : view.chosen === null
                  ? '使用自动提要'
                  : '已保存 ' + view.chosen.length + ' 段'}
            </span>
          </div>
          {view.stale && (
            <p role="alert" className="text-amber-200">
              原文或集序已变，整季生成将暂停。请重新选择原文，或恢复自动提要。
            </p>
          )}
          {view.excerpts.length > 0 ? (
            <>
              <ul className="max-h-64 space-y-2 overflow-y-auto">
                {view.excerpts.map((e) => (
                  <li key={e.key}>
                    <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-white/10 p-2">
                      <input
                        type="checkbox"
                        className="mt-1 shrink-0"
                        checked={keep.includes(e.key)}
                        onChange={(ev) => {
                          setEditing(true);
                          setKeep(ev.target.checked ? [...keep, e.key] : keep.filter((k) => k !== e.key));
                        }}
                      />
                      <span className="min-w-0 break-words">
                        <span className="block text-cyan-200">
                          第 {e.number} 集 · {e.source === 'title' ? '标题' : '梗概'}
                        </span>
                        {e.text}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="rounded-lg bg-black/20 p-3">
                <h4 className="font-medium text-white">{editing ? '手选提要预览' : '自动提要预览'}</h4>
                {preview === null ? (
                  <p role="alert" className="text-amber-300">
                    请缩减至 100 段、1,600 字以内。
                  </p>
                ) : (
                  <p className={'whitespace-pre-wrap break-words ' + (previewOpen ? '' : 'line-clamp-5')}>
                    {preview || '不带前情'}
                  </p>
                )}
                {!!preview && (preview.length > 120 || preview.split('\n').length > 4) && (
                  <button
                    className="mt-1 underline"
                    type="button"
                    aria-expanded={previewOpen}
                    onClick={() => setPreviewOpen(!previewOpen)}
                  >
                    {previewOpen ? '收起' : '展开全文'}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={button}
                  disabled={!editing || preview === null}
                  onClick={() => {
                    if (keep.length || window.confirm('保存后这集将不带前情，确认继续？'))
                      void send(view.project, keep);
                  }}
                >
                  保存本集选择
                </button>
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    setEditing(true);
                    setKeep([]);
                  }}
                >
                  清空选择
                </button>
                {editing && (
                  <button
                    type="button"
                    className="underline"
                    onClick={() => {
                      setEditing(view.chosen !== null);
                      setKeep(view.chosen ?? []);
                    }}
                  >
                    撤销改动
                  </button>
                )}
              </div>
            </>
          ) : (
            <p>没有可用的前序梗概或标题，本集不带前情。</p>
          )}
          {(view.stale || view.chosen !== null) && (
            <button
              className="underline"
              type="button"
              onClick={() => {
                if (window.confirm('清除这集的手选记录并恢复自动提要？')) void send(view.project, null);
              }}
            >
              恢复自动提要
            </button>
          )}
        </fieldset>
      )}
    </details>
  );
}
