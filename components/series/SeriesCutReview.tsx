'use client';
import { useEffect, useRef, useState } from 'react';
import type { ReviewEdge } from '@/lib/series-cut-review';
const notes = {
  external: '成片仅有外链，未读取画面。',
  missing: '本机没有可读成片。',
  'too-large': '成片超过 48 MiB。',
  unsupported: '无法可靠定位视频帧。',
};
function Card({ data }: { data: ReviewEdge }) {
  const { line, picture } = data;
  const title = '第 ' + data.number + ' 集 · ' + (data.edge === 'last' ? '末帧' : '首帧');
  return (
    <section className="min-w-0 space-y-2 rounded-xl bg-black/20 p-3 text-sm [overflow-wrap:anywhere]">
      <h4 className="font-medium text-teal-200">{title}</h4>
      {picture.state === 'ready' ? (
        <figure>
          <img
            className="aspect-video w-full rounded-md bg-black object-contain"
            alt={title}
            src={picture.image}
          />
          <figcaption className="mt-1 text-xs tabular-nums text-gray-300">
            {picture.timing.seconds.toFixed(3)} 秒 · 第 {picture.timing.ordinal + 1} 帧<br />
            PTS {picture.timing.pts} · 时基 {picture.timing.base}
          </figcaption>
        </figure>
      ) : (
        <p className="rounded bg-white/5 p-3 text-gray-300">{notes[picture.state]}</p>
      )}
      {line ? (
        <>
          <p className="text-xs text-gray-400">
            {data.edge === 'last' ? '末句' : '首句'} · 镜 {line.number} · {line.speaker || '未标角色'}
          </p>
          <p>{line.dialogue || '台词已隐藏'}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-2 text-xs leading-5">
            <dt className="text-gray-400">预设</dt>
            <dd>{line.voice || '未设定'}</dd>
            <dt className="text-gray-400">已录</dt>
            <dd>{line.recorded || '无记录'}</dd>
          </dl>
          {line.voice && line.recorded && line.voice !== line.recorded && (
            <p className="text-xs text-amber-200">本镜录音与当前预设不同。</p>
          )}
        </>
      ) : (
        <p>剧本没有可对照的台词。</p>
      )}
    </section>
  );
}
type Row = { id: string; episode_number: number | null };
export function SeriesCutReview({
  rows,
  seriesId,
  auth,
}: {
  rows: Row[];
  seriesId: string;
  auth: () => Record<string, string>;
}) {
  const options = rows
    .filter((r): r is Row & { episode_number: number } => r.episode_number != null)
    .sort((a, b) => a.episode_number - b.episode_number);
  const [from, setFrom] = useState(''),
    [to, setTo] = useState('');
  const [pair, setPair] = useState<{ from: ReviewEdge; to: ReviewEdge } | null>(null);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const current = useRef<AbortController | null>(null);
  const a = options.find((r) => r.id === from) ?? options[0];
  const following = options.filter((r) => r.episode_number > a.episode_number);
  const b = following.find((r) => r.id === to) ?? following[0];
  const key = JSON.stringify([seriesId, a?.id, b?.id, a?.episode_number, b?.episode_number]);
  useEffect(() => {
    setPair(null);
    setError('');
    setBusy(false);
    return () => current.current?.abort();
  }, [key]);
  if (!a || !b) return null;
  async function compare() {
    current.current?.abort();
    const op = new AbortController();
    current.current = op;
    setBusy(true);
    setPair(null);
    setError('');
    try {
      const response = await fetch(
        '/api/series/' +
          encodeURIComponent(seriesId) +
          '/cut-review?' +
          new URLSearchParams({ from: a.id, to: b.id }),
        { signal: op.signal, headers: auth(), cache: 'no-store' },
      );
      const data = await response.json();
      if (op.signal.aborted) return;
      if (!response.ok) {
        setError(data.error || '暂时无法审片。');
        return;
      }
      setPair(data);
    } catch {
      if (!op.signal.aborted) setError('暂时无法审片，请稍后重试。');
    } finally {
      if (!op.signal.aborted) setBusy(false);
    }
  }
  const changed =
    pair &&
    pair.from.line?.speaker &&
    pair.from.line.speaker === pair.to.line?.speaker &&
    pair.from.line.voice &&
    pair.to.line?.voice &&
    pair.from.line.voice !== pair.to.line.voice;
  return (
    <details className="mb-4 rounded-xl border border-white/10 bg-white/[.03] p-4 text-sm">
      <summary className="cursor-pointer font-medium">跨集审片</summary>
      <p className="my-3 text-xs leading-5 text-gray-400">
        只读本机 MP4。时间从各自的首帧算起。台词取自当前剧本，音色取自配音记录。
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label>
          前集
          <select
            className="ml-2 rounded bg-zinc-800 p-2"
            value={a.id}
            disabled={busy}
            onChange={(e) => {
              setFrom(e.target.value);
              setTo('');
            }}
          >
            {options
              .filter((r) => r.episode_number < options[options.length - 1].episode_number)
              .map((r) => (
                <option key={r.id} value={r.id}>
                  第 {r.episode_number} 集
                </option>
              ))}
          </select>
        </label>
        <label>
          后集
          <select
            className="ml-2 rounded bg-zinc-800 p-2"
            value={b.id}
            disabled={busy}
            onChange={(e) => setTo(e.target.value)}
          >
            {following.map((r) => (
              <option key={r.id} value={r.id}>
                第 {r.episode_number} 集
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="rounded-lg bg-teal-200 px-3 py-2 font-medium text-zinc-950 disabled:opacity-60"
          disabled={busy}
          onClick={compare}
        >
          {busy ? '读取成片中…' : '对照首尾'}
        </button>
      </div>
      <div aria-live="polite">
        {error && <p className="mt-3 text-amber-200">{error}</p>}
        {pair && (
          <>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Card data={pair.from} />
              <Card data={pair.to} />
            </div>
            {changed && <p className="mt-3 text-amber-200">同一角色的声音预设跨集发生变化，请确认。</p>}
          </>
        )}
      </div>
    </details>
  );
}
