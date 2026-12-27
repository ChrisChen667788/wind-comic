'use client';
import { useMemo, useState } from 'react';
import { episodeLines, defaultBoundaries, divideEpisodes } from '@/lib/episode-boundaries';
import { secondsLabel } from '@/lib/script-timing';

interface Props {
  disabled: boolean;
  filled: boolean;
  apply: (value: { title: string; premise: string }[]) => void;
}
export function EpisodeBoundaries({ disabled, filled, apply }: Props) {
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
      return { error: e instanceof Error ? e.message : '请检查原稿和集数。' };
    }
  }, [source, count, manual]);
  function changed() {
    if (receipt) setReceipt('changed');
  }
  function accept() {
    if (disabled || !preview?.episodes) return;
    if (filled && !window.confirm('替换下方所有集标题和梗概？现有编辑将丢失。')) return;
    apply(preview.episodes.map((row) => ({ title: '', premise: row.premise })));
    setReceipt('applied');
  }
  return (
    <details className="mb-4 rounded-xl border border-white/10 bg-white/5 p-4 text-xs leading-relaxed text-gray-300">
      <summary className="cursor-pointer text-sm text-cyan-200">已有长稿，手动调整分集边界</summary>
      <p className="my-3">
        每个非空行算一段，忽略行首尾空白。先按段数均分，再拖动分界。改原稿或集数会恢复均分。预览只在本页运行。
      </p>
      <label className="block">
        分集原稿
        <textarea
          value={source}
          rows={5}
          onChange={(e) => {
            setSource(e.target.value);
            setManual(undefined);
            changed();
          }}
          className="mt-1 w-full rounded-lg border border-white/15 bg-black/30 p-2 text-sm"
          placeholder="一行一句对白或动作，保留说话人"
        />
      </label>
      <div className="my-2 flex flex-wrap items-center justify-between gap-2">
        <label>
          目标集数{' '}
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
          恢复均分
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
            共 {preview.lines.length} 段。对白按语速估算，每段加 0.25 秒，△ 动作按 2
            秒计，场景标题不计时。实际时长以成片为准。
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
                    第 {i + 1} 集 · 段 {episode.start + 1}–{episode.end} · {episode.spoken} 段对白 · 约{' '}
                    {secondsLabel(episode.duration)}
                  </p>
                  <details className="mt-1">
                    <summary className="cursor-pointer">逐段查看</summary>
                    <ol className="mt-1 max-h-44 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {preview.lines.slice(episode.start, episode.end).map((line) => (
                        <li key={line.line}>
                          行 {line.line} · {line.text}
                        </li>
                      ))}
                    </ol>
                  </details>
                  {i < preview.boundaries.length && (
                    <div className="mt-3 rounded-lg bg-black/20 p-2">
                      <p className="[overflow-wrap:anywhere]">
                        本集末段 · {preview.lines[episode.end - 1].text}
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          className="min-h-10 shrink-0 text-cyan-200 disabled:opacity-40"
                          disabled={episode.end <= low}
                          onClick={() => move(episode.end - 1)}
                        >
                          前移一段
                        </button>
                        <input
                          className="min-w-0 flex-1 accent-cyan-300"
                          type="range"
                          min={low}
                          max={high}
                          value={episode.end}
                          disabled={low === high}
                          aria-label={'第 ' + (i + 1) + ' 集结束段'}
                          aria-valuetext={'第 ' + episode.end + ' 段之后'}
                          onChange={(e) => move(Number(e.target.value))}
                        />
                        <button
                          type="button"
                          className="min-h-10 shrink-0 text-cyan-200 disabled:opacity-40"
                          disabled={episode.end >= high}
                          onClick={() => move(episode.end + 1)}
                        >
                          后移一段
                        </button>
                      </div>
                      <p className="[overflow-wrap:anywhere]">下集开头 · {preview.lines[episode.end].text}</p>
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
            填入各集梗概
          </button>
          <p>
            填入时会关闭「创建后立即批量生成」。之后可编辑梗概，创建时才发送到项目。梗概会作为生成提示，后续生成可能改写对白。
          </p>
        </>
      )}
      {receipt && (
        <p role="status" className="mt-2 text-amber-100">
          {receipt === 'changed' ? '预览已变更，下方梗概仍保留上次内容。' : '已填入，请在下方复核各集内容。'}
        </p>
      )}
    </details>
  );
}
