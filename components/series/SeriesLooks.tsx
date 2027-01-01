'use client';
import { useSeriesCopy } from '@/components/series/messages';

import { useSeriesNotice } from './feedback';
import { useState } from 'react';
import { SceneCostume } from './SceneCostume';
import { lookOn, storyDay, activeOutfit, type CalendarView } from '@/lib/series-looks';

export function SeriesLooks({ seriesId, auth }: { seriesId: string; auth: () => Record<string, string> }) {
  const ui = useSeriesCopy();
  const [view, setView] = useState<CalendarView>();
  const [shot, setShot] = useState('');
  const [day, setDay] = useState('1');
  const [source, setSource] = useState('');
  const [missing, setMissing] = useState('');
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useSeriesNotice(ui);
  const [error, setError] = useState(false);
  const field = 'w-full min-w-0 rounded border border-white/15 bg-zinc-900 px-2 py-2 text-white';
  const button =
    'rounded border border-cyan-300/40 px-3 py-2 text-cyan-200 hover:bg-cyan-500/10 disabled:opacity-40';
  const selected = view?.sources.find((a) => a.id === source);
  const byId = new Map(view?.sources.map((a) => [a.id, a]));
  const current = view && storyDay(view.times, view.project, shot);
  const exact = view?.times.find((t) => t.project === view.project && t.shot === shot);
  const shots = view?.shots.filter((s) => !shot || s.id === shot) ?? [];

  async function send(change?: Record<string, unknown>, project = view?.project) {
    if (pending) return;
    setPending(true);
    setMessage('');
    setError(false);
    try {
      const url = '/api/series/' + encodeURIComponent(seriesId) + '/looks';
      const res = await fetch(url + (!change && project ? '?project=' + encodeURIComponent(project) : ''), {
        method: change ? 'PATCH' : 'GET',
        cache: 'no-store',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: change ? JSON.stringify({ ...change, project, revision: view?.revision }) : undefined,
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage({ error: data.error, fallback: 'actionFailed' });
        setError(true);
        return;
      }
      if (!Array.isArray(data?.sources) || !Array.isArray(data?.shots) || data.project == null) throw Error();
      setView(data);
      setMissing('');
      if (!change) {
        const keep =
          view?.project === data.project && data.shots.some((s: { id: string }) => s.id === shot) ? shot : '';
        setShot(keep);
        setDay(String(storyDay(data.times, data.project, keep) ?? 1));
        if (!data.sources.some((a: { id: string }) => a.id === source)) setSource(data.sources[0]?.id ?? '');
      }
      if (change?.action === 'look') setNote('');
      setMessage(change ? 'calendarSaved' : 'calendarLoaded');
    } catch {
      setMessage('verify');
      setError(true);
    } finally {
      setPending(false);
    }
  }

  function saveLook() {
    if (!view || !selected || !note.trim()) return;
    if (
      view.looks.some((l) => l.day === Number(day) && l.character === selected.character) &&
      !window.confirm(ui('replaceLook'))
    )
      return;
    void send({
      action: 'look',
      asset: source,
      character: selected.character,
      day: Number(day),
      note: note.trim(),
    });
  }
  return (
    <details
      className="mb-5 rounded-xl border border-white/10 p-4 text-xs leading-relaxed text-gray-300"
      onToggle={(e) => {
        if (e.currentTarget.open && !view) void send();
      }}
    >
      <summary className="cursor-pointer text-sm text-cyan-200">{ui('looks')}</summary>
      <p className="mt-2">
        {ui('dayHelp')}
      </p>
      <div className="my-2 flex flex-wrap items-center justify-between gap-2">
        <span role="status" className={error ? 'text-amber-300' : ''}>
          {pending ? ui('updating') : message}
        </span>
        <button className="underline" type="button" disabled={pending} onClick={() => void send()}>
          {ui('reload')}
        </button>
      </div>
      {view && (
        <fieldset className="min-w-0 space-y-3" disabled={pending}>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="min-w-0">
              {ui('chooseEpisode')}
              <select
                className={field}
                value={view.project}
                onChange={(e) => void send(undefined, e.target.value)}
              >
                {view.episodes.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ui('episode', { n: ep.number })}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              {ui('scope')}
              <select
                className={field}
                value={shot}
                onChange={(e) => {
                  setShot(e.target.value);
                  setDay(String(storyDay(view.times, view.project, e.target.value) ?? 1));
                }}
              >
                <option value="">{ui('whole')}</option>
                {view.shots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {ui('shot', { n: s.number })} · {s.names.join(ui('separator')) || ui('unnamed')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {ui('storyDay')}
              <input
                type="number"
                min={1}
                max={99999}
                className={field}
                value={day}
                onChange={(e) => setDay(e.target.value)}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={button}
              onClick={() => void send({ action: 'time', shot, day: Number(day) })}
            >
              {ui('saveDay')}
            </button>
            {exact && (
              <button
                type="button"
                className="underline"
                onClick={() => void send({ action: 'unset', shot })}
              >
                {shot ? ui('restoreDay') : ui('clearDay')}
              </button>
            )}
            <span>{current ? ui('currentDay', { n: current }) : ui('noDay')}</span>
          </div>
          <div className="border-t border-white/10 pt-3">
            <h4 className="font-medium text-white">{ui('fromDay', { n: day || '…' })}</h4>
            <p>
              {ui('lookHelp')}
            </p>
            {selected?.preview && (
              <div className="mt-2 flex items-center gap-3">
                {missing === selected.preview ? (
                  <span className="text-amber-200">{ui('previewFailed')}</span>
                ) : (
                  <img
                    key={selected.preview}
                    src={selected.preview}
                    alt={ui('portrait', { name: selected.character })}
                    width={80}
                    height={80}
                    className="size-20 rounded object-contain"
                    onError={() => setMissing(selected.preview!)}
                  />
                )}
                <span>
                  {selected.character} · {ui('episode', { n: selected.episode })}
                </span>
              </div>
            )}
            {view.sources.length ? (
              <div className="mt-2 grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <label className="min-w-0">
                  {ui('images')}
                  <select className={field} value={source} onChange={(e) => setSource(e.target.value)}>
                    {view.sources.map((s, i) => (
                      <option value={s.id} key={s.id}>
                        {s.character} · {ui('episode', { n: s.episode })} · {ui('image', { n: i + 1 })}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="min-w-0">
                  {ui('outfit')}
                  <input
                    className={field}
                    value={note}
                    placeholder={ui('outfitHint')}
                    maxLength={100}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  disabled={!selected || !note.trim() || missing === selected.preview}
                  className={button}
                  onClick={saveLook}
                >
                  {ui('saveLook')}
                </button>
              </div>
            ) : (
              <p className="text-amber-200">{ui('needLook')}</p>
            )}
          </div>
          <ul className="divide-y divide-white/10">
            {view.looks.map((l) => {
              const asset = view.sources.find((s) => s.id === l.asset && s.character === l.character);
              return (
                <li
                  key={JSON.stringify([l.character, l.day])}
                  className="flex items-center justify-between gap-3 py-1.5"
                >
                  <span className="min-w-0 break-words">
                    {ui('since', { n: l.day })} · {l.character} · {l.note}{' '}
                    {asset ? ui('aside', { value: ui('episode', { n: asset.episode }) }) : ui('missingAsset')}
                  </span>
                  <button
                    type="button"
                    className="shrink-0 underline"
                    onClick={() => {
                      if (window.confirm(ui('removeLook')))
                        void send({ action: 'remove', day: l.day, character: l.character });
                    }}
                  >
                    {ui('remove')}
                  </button>
                </li>
              );
            })}
          </ul>
          <SceneCostume key={view.project} view={view} send={send} />
          <div className="rounded-lg bg-black/20 p-3">
            <h4 className="font-medium text-white">{ui('references')}</h4>
            <p>{ui('referenceNote')}</p>
            {!shots.length && <p className="mt-2">{ui('noShots')}</p>}
            <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">
              {shots.map((s) => {
                const d = storyDay(view.times, view.project, s.id);
                return (
                  <li key={s.id} className="break-words">
                    {ui('shot', { n: s.number })} · {d ? ui('day', { n: d }) : ui('undated')} ·{' '}
                    {s.names
                      .map((name) => {
                        const active = activeOutfit(view.outfits, view.project, s.id, name, byId);
                        const l = active ?? lookOn(view.looks, name, d);
                        const ok = l && view.sources.some((a) => a.id === l.asset && a.character === name);
                        const source = l && byId.get(l.asset);
                        return (
                          name +
                          '（' +
                          (ok && source
                            ? l.note +
                              ' · ' +
                              (active ? '场次' : '剧情日') +
                              ' · 第 ' +
                              source.episode +
                              ' 集 v' +
                              source.version
                            : '原参考') +
                          '）'
                        );
                      })
                      .join(ui('separator')) || ui('unnamed')}
                  </li>
                );
              })}
            </ul>
          </div>
        </fieldset>
      )}
    </details>
  );
}
