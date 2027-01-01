'use client';
import { useSeriesCopy } from '@/components/series/messages';
import { useState } from 'react';
import { factLabels, useSeriesNotice } from './feedback';
import { factKinds, overlaps, type SeriesFact } from '@/lib/series-facts';

interface Props {
  seriesId: string;
  numbers: number[];
  auth: () => Record<string, string>;
}
export function SeriesFacts({ seriesId, numbers, auth }: Props) {
  const ui = useSeriesCopy();
  const [record, setRecord] = useState<{ revision: number; facts: SeriesFact[] }>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useSeriesNotice(ui);
  const [episode, setEpisode] = useState(numbers[0]);
  const [all, setAll] = useState(false);
  const [field, set] = useState<SeriesFact>({
    kind: factKinds[0],
    key: '',
    value: '',
    from: numbers[0],
    to: numbers[numbers.length - 1],
  });
  if (!numbers.length) return null;
  const available = record?.facts ?? [];
  const visible = available.filter((f) => all || (f.from <= episode && f.to >= episode));
  const related = available.filter((f) => overlaps(f, field));
  async function send(action?: 'set' | 'remove', fact = field) {
    if (pending) return;
    if (action === 'remove' && !window.confirm(ui('removeFact'))) return;
    if (action === 'set' && related.length && !window.confirm(ui('replaceFact')))
      return;
    setPending(true);
    setMessage('');
    try {
      const r = await fetch('/api/series/' + encodeURIComponent(seriesId) + '/facts', {
        method: action ? 'PATCH' : 'GET',
        headers: auth(),
        cache: 'no-store',
        body: action ? JSON.stringify({ action, fact, revision: record?.revision }) : undefined,
      });
      const data = await r.json();
      if (!r.ok) {
        setMessage({ error: data.error, fallback: 'saveFailed' });
        return;
      }
      if (!Array.isArray(data.facts) || !Number.isInteger(data.revision)) throw Error();
      setRecord(data);
      if (action) {
        if (action === 'set') {
          setEpisode(fact.from);
          set({ ...field, key: '', value: '' });
        }
        setMessage(action === 'set' ? 'saved' : 'deleted');
      } else setMessage('loaded');
    } catch {
      setMessage('kept');
    } finally {
      setPending(false);
    }
  }
  function pick(label: string, value: number, change: (n: number) => void) {
    return (
      <label>
        {label}{' '}
        <select
          className="rounded bg-zinc-900 p-2 text-white"
          value={value}
          onChange={(e) => change(Number(e.target.value))}
        >
          {numbers.map((n) => (
            <option key={n} value={n}>
              {ui('episode', { n })}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <details
      className="mb-5 rounded-xl border border-white/10 p-4 text-xs leading-relaxed text-gray-300"
      onToggle={(e) => {
        if (e.currentTarget.open && !record) void send();
      }}
    >
      <summary className="cursor-pointer text-sm text-cyan-200">{ui('facts')}</summary>
      <p className="my-2">
        {ui('factHelp')}
      </p>
      <fieldset disabled={pending} className="min-w-0">
        <div className="flex flex-wrap items-center gap-3">
          {pick(ui('view'), episode, (n) => {
            setEpisode(n);
            setAll(false);
          })}
          <label>
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> {ui('records')}
          </label>
          <button type="button" className="min-h-10 underline" onClick={() => void send()}>
            {ui('reload')}
          </button>
        </div>
        <div role="status">{pending ? ui('wait') : message}</div>
        {record && (
          <>
            {!visible.length && <p className="my-2">{ui('none')}</p>}
            <ul className="max-h-60 overflow-auto">
              {visible.map((f) => (
                <li
                  className="my-2 rounded bg-black/20 p-2 [overflow-wrap:anywhere]"
                  key={JSON.stringify([f.kind, f.key, f.from])}
                >
                  <strong>
                    {ui(factLabels[f.kind])} · {f.key} · {ui('episode', { n: f.from === f.to ? f.from : f.from + '–' + f.to })}
                  </strong>
                  <p className="whitespace-pre-wrap">{f.value}</p>
                  <div className="flex gap-4">
                    {numbers.includes(f.from) && numbers.includes(f.to) && (
                      <button
                        className="min-h-9 underline"
                        type="button"
                        onClick={() => {
                          set({ ...f, from: all ? f.from : episode });
                          setMessage('loadedForEdit');
                        }}
                      >
                        {ui('edit')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="min-h-9 underline"
                      onClick={() => void send('remove', f)}
                    >
                      {ui('deleteRange')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <div className="my-3 flex flex-wrap items-center gap-3">
              <label>
                {ui('category')}{' '}
                <select
                  className="rounded bg-zinc-900 p-2 text-white"
                  value={field.kind}
                  onChange={(e) => set({ ...field, kind: e.target.value as SeriesFact['kind'] })}
                >
                  {factKinds.map((k) => (
                    <option key={k} value={k}>{ui(factLabels[k])}</option>
                  ))}
                </select>
              </label>
              {pick(ui('from'), field.from, (from) => set({ ...field, from }))}
              {pick(ui('to'), field.to, (to) => set({ ...field, to }))}
            </div>
            <label className="block">
              {ui('stableId')}
              <input
                className="my-1 block w-full rounded bg-black/30 p-2 text-sm"
                value={field.key}
                placeholder={ui('identifier')}
                maxLength={60}
                onChange={(e) => set({ ...field, key: e.target.value })}
              />
            </label>
            <label className="block">
              {ui('entry')}
              <textarea
                className="my-1 block w-full rounded bg-black/30 p-2 text-sm"
                value={field.value}
                placeholder={ui('entryHint')}
                maxLength={500}
                onChange={(e) => set({ ...field, value: e.target.value })}
              />
            </label>
            {field.from > field.to ? (
              <p role="alert">{ui('badRange')}</p>
            ) : (
              related.length > 0 && (
                <p className="text-amber-200">
                  {ui('overlap', {
                    ranges: related.map((f) => ui('episode', { n: f.from + '–' + f.to })).join(ui('separator')),
                  })}
                </p>
              )
            )}
            <button
              type="button"
              className="mt-2 min-h-10 rounded bg-cyan-500/20 px-3 disabled:opacity-40"
              disabled={!field.key.trim() || !field.value.trim() || field.from > field.to}
              onClick={() => void send('set')}
            >
              {ui('saveFact')}
            </button>
          </>
        )}
      </fieldset>
    </details>
  );
}
