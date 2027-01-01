'use client';
import { useSeriesCopy } from '@/components/series/messages';
import { useState } from 'react';
import type { SeriesPilot as Pilot } from '@/lib/repos/series-pilot';

export type Trial = { project: string; estimate: number };
export function SeriesPilot({
  pilot,
  trial,
  episodes,
  busy,
  start,
  review,
}: {
  pilot: Pilot | null;
  trial: Trial | null;
  episodes: { id: string; episode_number: number | null }[];
  busy: boolean;
  start: (id: string) => void;
  review: (decision: 'approve' | 'reject') => void;
}) {
  const ui = useSeriesCopy();
  const [seen, setSeen] = useState(false);
  const [failed, setFailed] = useState(false);
  const number = episodes.find((ep) => ep.id === (trial?.project ?? pilot?.project))?.episode_number;
  if (!pilot && !trial) return null;
  return (
    <section
      className="mb-4 rounded-xl border border-cyan-300/20 bg-cyan-950/20 p-4 text-sm text-slate-200"
      aria-label={ui('pilot')}
    >
      <h2 className="font-medium text-cyan-200">{ui('pilotTitle')}{number != null ? ' · ' + ui('episode', { n: number }) : ''}</h2>
      <p className="my-2 text-xs leading-5 text-slate-300" role="status">
        {!pilot
          ? ui('pilotIntro')
          : {
              running: ui('running'),
              review: ui('review'),
              retry: ui('retry'),
              rejected: ui('rejected'),
              changed: ui('pilotChanged'),
              approved: ui('approved'),
            }[pilot.phase]}
      </p>
      {trial && (
        <>
          <p className="mb-3 text-xs leading-5">
            {ui('pilotCost', { cost: trial.estimate.toFixed(2) })}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => start(trial.project)}
            className="rounded-lg bg-cyan-300 px-3 py-2 font-medium text-slate-950 disabled:opacity-40"
          >
            {pilot ? ui('retryPilot') : ui('startPilot')}
          </button>
        </>
      )}
      {pilot?.phase === 'review' && pilot.url && (
        <>
          <video
            className="mb-3 max-h-80 w-full rounded-lg bg-black"
            src={pilot.url}
            controls
            preload="metadata"
            onPlaying={() => {
              setSeen(true);
              setFailed(false);
            }}
            onError={() => {
              setSeen(false);
              setFailed(true);
            }}
          />
          {failed && <p className="mb-2 text-amber-300">{ui('playbackFailed')}</p>}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !seen}
              onClick={() => review('approve')}
              className="rounded-lg bg-cyan-300 px-3 py-2 text-slate-950 disabled:opacity-40"
            >
              {ui('approve')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => review('reject')}
              className="rounded-lg border border-white/20 px-3 py-2 disabled:opacity-40"
            >
              {ui('reject')}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
