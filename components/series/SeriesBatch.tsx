'use client';
import { useSeriesCopy } from '@/components/series/messages';
import { useState } from 'react';
import {
  planSeriesBatch,
  centsFromText,
  type BatchRow,
  type BatchOffer,
  type BatchSelection,
} from '@/lib/series-batch-plan';

export function SeriesBatch({
  rows,
  offer,
  force,
  busy,
  start,
  close,
  only,
}: {
  rows: BatchRow[];
  offer: BatchOffer;
  force: boolean;
  busy: boolean;
  start: (selection: BatchSelection) => void;
  close: () => void;
  only?: string;
}) {
  const ui = useSeriesCopy();
  const price = (amount: number) => ui('cny', { cost: (amount / 100).toFixed(2) });
  const available = rows.filter((e) =>
    force ? e.status !== 'active' : e.status === 'draft' || e.status === 'failed',
  );
  const [ids, setIds] = useState(() => available.filter((e) => !only || only === e.id).map((e) => e.id));
  const [limit, setLimit] = useState(() => ((offer.unitCents * ids.length) / 100).toFixed(2));
  const [parallel, setParallel] = useState(1);
  const request = { ids, revision: offer.revision, limitCents: centsFromText(limit.replace(/^(\d+),(\d{1,2})$/, '$1.$2')), parallel };
  const plan = planSeriesBatch(rows, offer, request, force);
  const allowed = new Set(plan?.selected.map((e) => e.id));
  return (
    <section
      aria-label={ui('batch')}
      className="mb-4 rounded-xl border border-white/15 p-4 text-sm text-gray-200"
    >
      <h2 className="mb-2 font-medium">{force ? ui('regen') : ui('batch')}</h2>
      <p className="text-xs leading-5 text-gray-300">
        {ui('batchHelp')}
      </p>
      <div className="mt-3 flex flex-wrap gap-3">
        <label className="grid gap-1">
          {ui('limit')}
          <input
            className="w-40 rounded-lg border border-white/20 bg-black/20 px-2 py-2"
            value={limit}
            inputMode="decimal"
            onChange={(e) => setLimit(e.target.value)}
            aria-invalid={request.limitCents < 0}
          />
        </label>
        <label className="grid gap-1">
          {ui('parallel')}
          <select
            className="rounded-lg bg-slate-800 px-2 py-2"
            value={parallel}
            onChange={(e) => setParallel(Number(e.target.value))}
          >
            {Array.from({ length: offer.parallel }, (_, i) => (
              <option key={i} value={i + 1}>
                {ui('count', { n: i + 1 })}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="mt-2 text-xs text-gray-400">
        {offer.queue ? ui('queued') : ui('parallelLimit', { n: offer.parallel })}
      </p>
      <div className="my-2 flex gap-4 text-cyan-200">
        <button type="button" onClick={() => setIds(available.map((e) => e.id))}>
          {ui('all')}
        </button>
        <button type="button" onClick={() => setIds([])}>
          {ui('clear')}
        </button>
      </div>
      <div className="max-h-64 overflow-y-auto">
        {available.map((e) => (
          <label key={e.id} className="flex cursor-pointer items-center gap-2 border-t border-white/10 py-2">
            <input
              type="checkbox"
              aria-label={ui('select', { n: e.episode_number ?? '?' })}
              checked={ids.includes(e.id)}
              onChange={(ev) => setIds(ev.target.checked ? [...ids, e.id] : ids.filter((i) => i !== e.id))}
            />
            <span className="min-w-0 flex-1 break-words">
              {ui('episode', { n: e.episode_number ?? '?' })} · {e.title}
            </span>
            <span className="text-xs tabular-nums">{price(offer.unitCents)}</span>
            <span className="max-w-24 text-right text-xs text-amber-200">
              {!ids.includes(e.id) ? ui('unselected') : allowed.has(e.id) ? ui('included') : ui('defer')}
            </span>
          </label>
        ))}
      </div>
      <p role="status" className="my-3 text-sm">
        {request.limitCents < 0
          ? ui('invalidLimit')
          : !plan
            ? ui('choose')
            : !plan.selected.length
              ? ui('notEnough')
              : ui('summary', {
                  n: plan.selected.length,
                  cost: price(plan.estimateCents),
                  held: plan.deferred.length,
                })}
      </p>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={busy || !plan?.selected.length}
          onClick={() => start(request)}
          className="rounded-lg bg-cyan-300 px-3 py-2 text-slate-950 disabled:opacity-40"
        >
          {force ? ui('confirmRedo') : ui('confirmGenerate')}
        </button>
        <button type="button" disabled={busy} onClick={close}>
          {ui('cancel')}
        </button>
      </div>
    </section>
  );
}
