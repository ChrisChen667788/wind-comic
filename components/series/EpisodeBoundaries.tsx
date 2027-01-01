'use client';
import { useSeriesCopy } from '@/components/series/messages';
import { useMemo, useState } from 'react';
import { episodeLines, defaultBoundaries, divideEpisodes } from '@/lib/episode-boundaries';

interface Props {
  disabled: boolean;
  filled: boolean;
  apply: (value: { title: string; premise: string }[]) => void;
}
export function EpisodeBoundaries({ disabled, filled, apply }: Props) {
  const ui = useSeriesCopy();
  const [source, setSource] = useState('');
  const [count, setCount] = useState('2');
  const [manual, setManual] = useState<number[]>();
  const [receipt, setReceipt] = useState<'applied' | 'changed'>();
  const preview = useMemo(() => {
    if (!source.trim()) return;
    try {
      const lines = episodeLines(source);
      const boundaries = manual ?? defaultBoundaries(lines.length, Number(count));
      const episodes = divideEpisodes(lines, boundaries);
      return { lines, boundaries, episodes };
    } catch (e) {
      const error = e instanceof RangeError ? (source.length > 32000 ? 'tooLong' : 'countLimit') : 'checkInput';
      return { error: ui(error) };
    }
  }, [source, count, manual, ui]);
  function changed() {
    if (receipt) setReceipt('changed');
  }
  function accept() {
    if (disabled || !preview?.episodes) return;
    if (filled && !window.confirm(ui('confirmReplace'))) return;
    apply(preview.episodes.map((row) => ({ title: '', premise: row.premise })));
    setReceipt('applied');
  }
  return (
    <details className="mb-4 rounded-xl border border-white/10 bg-white/5 p-4 text-xs leading-relaxed text-gray-300">
      <summary className="cursor-pointer text-sm text-cyan-200">{ui('boundaries')}</summary>
      <p className="my-3">
        {ui('boundaryHelp')}
      </p>
      <label className="block">
        {ui('script')}
        <textarea
          value={source}
          rows={5}
          onChange={(e) => {
            setSource(e.target.value);
            setManual(undefined);
            changed();
          }}
          className="mt-1 w-full rounded-lg border border-white/15 bg-black/30 p-2 text-sm"
          placeholder={ui('scriptHint')}
        />
      </label>
      <div className="my-2 flex flex-wrap items-center justify-between gap-2">
        <label>
          {ui('targetCount')}{' '}
          <input
            type="number"
            min={1}
            max={50}
            value={count}
            className="w-16 rounded border border-white/15 bg-black/30 px-2 py-1.5 text-sm"
            onChange={(e) => {
              setCount(e.target.value);
              setManual(undefined);
              changed();
            }}
          />
        </label>
        <button
          type="button"
          disabled={!manual}
          onClick={() => {
            setManual(undefined);
            changed();
          }}
          className="min-h-9 underline disabled:opacity-50"
        >
          {ui('resetSplit')}
        </button>
      </div>
      {preview?.error && (
        <p role="alert" className="text-amber-200">
          {preview.error}
        </p>
      )}
      {preview?.episodes && (
        <>
          <p>
            {ui('timing', { n: preview.lines.length })}
          </p>
          <ol className="mt-2 max-h-[34rem] overflow-auto">
            {preview.episodes.map((episode, i) => {
              const low = (preview.boundaries[i - 1] ?? 0) + 1;
              const high = (preview.boundaries[i + 1] ?? preview.lines.length) - 1;
              const move = (position: number) => {
                if (!Number.isSafeInteger(position) || position < low || position > high) return;
                setManual(preview.boundaries.map((x, j) => (j === i ? position : x)));
                changed();
              };
              return (
                <li key={i} className="border-t border-white/10 py-3">
                  <p aria-live="polite" className="text-cyan-100">
                    {ui('episode', { n: i + 1 })} ·{' '}
                    {ui('range', {
                      a: episode.start + 1, b: episode.end, lines: episode.spoken,
                      sec: Number((episode.duration / 100).toFixed(2)),
                    })}
                  </p>
                  <details className="mt-1">
                    <summary className="cursor-pointer">{ui('inspect')}</summary>
                    <ol className="mt-1 max-h-44 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {preview.lines.slice(episode.start, episode.end).map((line) => (
                        <li key={line.line}>
                          {ui('line', { n: line.line })} · {line.text}
                        </li>
                      ))}
                    </ol>
                  </details>
                  {i < preview.boundaries.length && (
                    <div className="mt-3 rounded-lg bg-black/20 p-2">
                      <p className="[overflow-wrap:anywhere]">
                        {ui('lastLine')} · {preview.lines[episode.end - 1].text}
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          className="min-h-10 shrink-0 text-cyan-200 disabled:opacity-40"
                          disabled={episode.end <= low}
                          onClick={() => move(episode.end - 1)}
                        >
                          {ui('earlier')}
                        </button>
                        <input
                          className="min-w-0 flex-1 accent-cyan-300"
                          type="range"
                          min={low}
                          max={high}
                          value={episode.end}
                          disabled={low === high}
                          aria-label={ui('endAt', { n: i + 1 })}
                          aria-valuetext={ui('after', { n: episode.end })}
                          onChange={(e) => move(Number(e.target.value))}
                        />
                        <button
                          type="button"
                          className="min-h-10 shrink-0 text-cyan-200 disabled:opacity-40"
                          disabled={episode.end >= high}
                          onClick={() => move(episode.end + 1)}
                        >
                          {ui('later')}
                        </button>
                      </div>
                      <p className="[overflow-wrap:anywhere]">{ui('nextLine')} · {preview.lines[episode.end].text}</p>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          <button
            type="button"
            onClick={accept}
            disabled={disabled}
            className="my-2 min-h-10 rounded-lg bg-cyan-500/20 px-4 font-semibold text-cyan-100 disabled:opacity-50"
          >
            {ui('apply')}
          </button>
          <p>
            {ui('applyHelp')}
          </p>
        </>
      )}
      {receipt && (
        <p role="status" className="mt-2 text-amber-100">
          {receipt === 'changed' ? ui('changed') : ui('applied')}
        </p>
      )}
    </details>
  );
}
