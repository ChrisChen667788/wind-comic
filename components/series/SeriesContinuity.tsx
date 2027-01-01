'use client';
import { useSeriesCopy } from '@/components/series/messages';
import { useState } from 'react';
import { issueLabels, referenceMessage, useSeriesNotice } from './feedback';
import { checkEpisodeOrder, type EpisodeReferences } from '@/lib/series-continuity';

export function SeriesContinuity({
  seriesId,
  auth,
}: {
  seriesId: string;
  auth: () => Record<string, string>;
}) {
  const ui = useSeriesCopy();
  const [source, setSource] = useState<EpisodeReferences[]>();
  const [draft, setDraft] = useState<EpisodeReferences[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useSeriesNotice(ui);
  const [filter, setFilter] = useState('');
  async function load() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/series/' + encodeURIComponent(seriesId) + '/continuity', {
        headers: auth(),
        cache: 'no-store',
      });
      const data = await r.json();
      if (!r.ok || !Array.isArray(data.rows)) {
        setError({ error: data.error, fallback: 'cannotCheck' });
        return;
      }
      setDraft(data.rows);
      setSource(data.rows);
      setFilter('');
    } catch {
      setError('cannotRead');
    } finally {
      setBusy(false);
    }
  }
  function move(i: number, delta: number) {
    const next = [...draft];
    const j = i + delta;
    [next[i], next[j]] = [next[j], next[i]];
    setDraft(next);
  }
  const issues = checkEpisodeOrder(draft);
  const show = issues.filter((n) => !filter || n.category === filter);
  const styles = 'px-2 py-1 text-cyan-200 hover:underline disabled:opacity-30';
  return (
    <details
      className="mb-5 rounded-xl border border-white/10 p-4 text-xs leading-relaxed text-gray-300"
      onToggle={(e) => {
        if (e.currentTarget.open && !source) void load();
      }}
    >
      <summary className="cursor-pointer text-sm text-cyan-200">{ui('continuity')}</summary>
      <p className="my-2">
        {ui('continuityHelp')}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="underline" disabled={busy} onClick={() => void load()}>
          {ui('recheck')}
        </button>
        <button
          type="button"
          className="underline"
          disabled={busy || !source || draft === source}
          onClick={() => {
            setDraft(source ?? []);
            setFilter('');
          }}
        >
          {ui('restoreOrder')}
        </button>
        <span role="status">
          {busy
            ? ui('checking')
            : error
              ? error
              : source
                ? ui('sorted', { n: draft.length, issues: issues.length })
                : ''}
        </span>
      </div>
      {source && !error && (
        <fieldset className="mt-3 min-w-0 space-y-3" disabled={busy}>
          <ol className="max-h-52 divide-y divide-white/10 overflow-y-auto">
            {draft.map((e, i) => (
              <li className="flex flex-wrap items-center justify-between py-1" key={e.project}>
                <span>
                  {i + 1}. {ui('episode', { n: e.number })} · {ui('shots', { n: e.shots.length })}
                </span>
                <span>
                  {[-1, 1].map((d) => (
                    <button
                      key={d}
                      type="button"
                      className={styles}
                      aria-label={ui(d > 0 ? 'moveDown' : 'moveUp', { n: e.number })}
                      disabled={!draft[i + d]}
                      onClick={() => move(i, d)}
                    >
                      {d > 0 ? ui('down') : ui('up')}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={draft.length <= 1}
                    className={styles}
                    aria-label={ui('skipEpisode', { n: e.number })}
                    onClick={() => setDraft(draft.filter((r) => r !== e))}
                  >
                    {ui('skip')}
                  </button>
                </span>
              </li>
            ))}
          </ol>
          <label className="block">
            {ui('issueType')}{' '}
            <select
              className="rounded bg-zinc-900 p-2 text-white"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">{ui('any')}</option>
              {Object.entries(issueLabels).map(([k, key]) => (
                <option key={k} value={k}>{ui(key)}</option>
              ))}
            </select>
          </label>
          <p>
            {ui('referenceHelp')}
          </p>
          {show.length ? (
            <ul className="max-h-72 space-y-2 overflow-y-auto">
              {show.map((n, i) => (
                <li key={i} className="break-words rounded-lg bg-black/20 p-2">
                  <a
                    className="mr-2 text-cyan-200 underline"
                    target="_blank"
                    rel="noopener noreferrer"
                    href={
                      '/projects/' + encodeURIComponent(n.project) + (n.shot ? '#series-shot-' + n.shot : '')
                    }
                  >
                    {ui('episode', { n: n.number })}{n.shot ? ' · ' + ui('shot', { n: n.shot }) : ''}
                  </a>
                  <span>
                    {ui(issueLabels[n.category])} · {referenceMessage(ui, n)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p>{ui('clean')}</p>
          )}
        </fieldset>
      )}
    </details>
  );
}
