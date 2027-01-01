'use client';
import { useSeriesCopy } from '@/components/series/messages';
import { checkpointLabel } from './feedback';
import { useState, useEffect } from 'react';
import type { BatchOffer, BatchRow, BatchSelection } from '@/lib/series-batch-plan';

type Info = {
  project: string;
  status: string;
  saved: string;
  stage: string;
  queueStage: string | null;
  rendered: number;
  shots: number;
  pending: boolean;
  canResume: boolean;
};
export function SeriesRecovery({
  rows,
  seriesId,
  auth,
  offer,
  busy,
  held,
  resume,
}: {
  rows: BatchRow[];
  seriesId: string;
  auth: () => Record<string, string>;
  offer: BatchOffer;
  busy: boolean;
  held: boolean;
  resume: (batch: BatchSelection) => void;
}) {
  const ui = useSeriesCopy();
  const [id, setId] = useState('');
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const current = rows.find((e) => e.id === id);
  const status = current?.status;
  useEffect(() => {
    setInfo(null);
    setError(false);
    if (!id || !status) return;
    const abort = new AbortController();
    async function check() {
      try {
        const r = await fetch(
          '/api/series/' + encodeURIComponent(seriesId) + '/recovery?project=' + encodeURIComponent(id),
          { headers: auth(), signal: abort.signal, cache: 'no-store' },
        );
        if (!r.ok) throw new Error();
        const result = await r.json();
        if (!abort.signal.aborted) setInfo(result);
      } catch {
        if (!abort.signal.aborted) setError(true);
      }
    }
    void check();
    return () => abort.abort();
  }, [id, status, seriesId, auth, refresh, offer.revision]);
  return (
    <section
      aria-label={ui('epProgress')}
      className="mb-4 rounded-xl border border-white/10 p-4 text-sm text-gray-200"
    >
      <div className="flex flex-wrap items-center gap-3">
        <label className="min-w-0 flex-1">
          {ui('recovery')}
          <select
            className="mt-2 w-full rounded-lg bg-slate-800 p-2"
            value={current ? id : ''}
            onChange={(e) => setId(e.target.value)}
          >
            <option value="">{ui('recoveryChoice')}</option>
            {rows.map((e) => (
              <option key={e.id} value={e.id}>
                {ui('episode', { n: e.episode_number ?? '?' })}{e.status === 'failed' ? ui('failed') : ''} · {e.title}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={!current || busy}
          onClick={() => setRefresh((r) => r + 1)}
          className="mt-6 text-cyan-200 disabled:opacity-40"
        >
          {ui('recheck')}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-amber-300">
          {ui('recoveryErr')}
        </p>
      )}
      {current && info?.project === current.id && (
        <div role="status" className="mt-3 space-y-2 text-xs leading-5 text-gray-300">
          <p>
            {ui('stage')} · {checkpointLabel(ui, info.stage)}
            {info.queueStage ? ' · ' + ui('queueStage') + ' · ' + checkpointLabel(ui, info.queueStage) : ''}
          </p>
          <p>{ui('assets')} · {checkpointLabel(ui, info.saved)}</p>
          <p>
            {ui('rendered', { rendered: info.rendered, shots: info.shots })}
          </p>
          {info.pending ? (
            ui('alreadyQueued')
          ) : held ? (
            ui('finishPilot')
          ) : status !== 'failed' || !info.canResume ? (
            ui('failedOnly')
          ) : (
            <>
              <p>
                {ui('resumeCost', { cost: (offer.unitCents / 100).toFixed(2) })}
              </p>
              <button
                type="button"
                disabled={busy}
                className="rounded-lg bg-cyan-300 px-3 py-2 text-sm text-slate-950 disabled:opacity-40"
                onClick={() =>
                  resume({
                    ids: [id],
                    recover: id,
                    revision: offer.revision,
                    parallel: 1,
                    limitCents: offer.unitCents,
                  })
                }
              >
                {ui('resumeOne', { n: current.episode_number ?? '?' })}
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
