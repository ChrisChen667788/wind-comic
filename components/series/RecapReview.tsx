'use client';
import { useSeriesCopy } from '@/components/series/messages';
import { useSeriesNotice } from './feedback';
import { useState } from 'react';
import { assembleRecap, type RecapView } from '@/lib/recap-review';

export function RecapReview({ seriesId, auth }: { seriesId: string; auth: () => Record<string, string> }) {
  const ui = useSeriesCopy();
  const [view, setView] = useState<RecapView>();
  const [keep, setKeep] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useSeriesNotice(ui);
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
      !window.confirm(ui('discard'))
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
        setMessage({ error: result.error, fallback: 'retryRequest' });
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
          ? 'loadedSource'
          : chosen === null
            ? 'restored'
            : 'reviewSaved',
      );
    } catch {
      setError(true);
      setMessage('unknownResult');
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
      <summary className="cursor-pointer text-sm text-cyan-200">{ui('recap')}</summary>
      <p className="mt-2">
        {ui('recapHelp')}
      </p>
      <div className="my-2 flex flex-wrap items-center justify-between gap-2">
        <span role="status" className={error ? 'text-amber-300' : ''}>
          {busy ? ui('processing') : message}
        </span>
        <button type="button" disabled={busy} className="underline" onClick={() => void send()}>
          {ui('reload')}
        </button>
      </div>
      {view && (
        <fieldset className="min-w-0 space-y-3" disabled={busy}>
          <div className="flex flex-wrap items-center gap-3">
            <label>
              {ui('target')}{' '}
              <select
                className="rounded bg-zinc-900 p-2 text-white"
                value={view.project}
                onChange={(e) => void send(e.target.value)}
              >
                {view.episodes.map((e) => (
                  <option key={e.project} value={e.project}>
                    {ui('episode', { n: e.number })}
                  </option>
                ))}
              </select>
            </label>
            <span>
              {view.stale
                ? ui('needsReview')
                : view.chosen === null
                  ? ui('automatic')
                  : ui('savedParts', { n: view.chosen.length })}
            </span>
          </div>
          {view.stale && (
            <p role="alert" className="text-amber-200">
              {ui('recapStale')}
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
                          {ui('episode', { n: e.number })} · {e.source === 'title' ? ui('title') : ui('outline')}
                        </span>
                        {e.text}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="rounded-lg bg-black/20 p-3">
                <h4 className="font-medium text-white">{editing ? ui('manualPreview') : ui('autoPreview')}</h4>
                {preview === null ? (
                  <p role="alert" className="text-amber-300">
                    {ui('recapLimit')}
                  </p>
                ) : (
                  <p className={'whitespace-pre-wrap break-words ' + (previewOpen ? '' : 'line-clamp-5')}>
                    {preview || ui('noRecap')}
                  </p>
                )}
                {!!preview && (preview.length > 120 || preview.split('\n').length > 4) && (
                  <button
                    className="mt-1 underline"
                    type="button"
                    aria-expanded={previewOpen}
                    onClick={() => setPreviewOpen(!previewOpen)}
                  >
                    {previewOpen ? ui('collapse') : ui('expand')}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={button}
                  disabled={!editing || preview === null}
                  onClick={() => {
                    if (keep.length || window.confirm(ui('confirmNone')))
                      void send(view.project, keep);
                  }}
                >
                  {ui('saveSelection')}
                </button>
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    setEditing(true);
                    setKeep([]);
                  }}
                >
                  {ui('clear')}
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
                    {ui('undo')}
                  </button>
                )}
              </div>
            </>
          ) : (
            <p>{ui('noPrevious')}</p>
          )}
          {(view.stale || view.chosen !== null) && (
            <button
              className="underline"
              type="button"
              onClick={() => {
                if (window.confirm(ui('confirmAuto'))) void send(view.project, null);
              }}
            >
              {ui('restoreAuto')}
            </button>
          )}
        </fieldset>
      )}
    </details>
  );
}
