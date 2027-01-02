'use client';
import { useEffect, useRef, useState } from 'react';
import {
  readingDecision,
  readingUses,
  type ApprovedReading,
  type Reading,
  type ReadingDecision,
} from '@/lib/pronunciation';

const field = 'block w-full min-w-0 rounded-lg border border-white/15 bg-zinc-950 px-2 py-2';
const action = 'rounded-lg bg-white/10 px-3 py-2 disabled:opacity-40 focus-visible:outline';
export function DialectAudition({
  entries,
  approved,
  editable,
  blocked,
  onDecision,
}: {
  entries: Reading[];
  approved: ApprovedReading[];
  editable: boolean;
  blocked: boolean;
  onDecision: (v: ReadingDecision) => void;
}) {
  const [word, pick] = useState(entries[0].word);
  const [category, choose] = useState<ApprovedReading['category']>('地名');
  const [start, from] = useState('0'),
    [end, to] = useState('');
  const [duration, length] = useState(0);
  const [error, report] = useState(''),
    [busy, wait] = useState(false);
  const [playing, play] = useState(false),
    [heard, confirm] = useState(false);
  const context = useRef<AudioContext | null>(null);
  const data = useRef<AudioBuffer | null>(null);
  const active = useRef<AudioBufferSourceNode | null>(null);
  const turn = useRef(0);
  const saved = approved.find((x) => x.word === word);
  const row = entries.find((x) => x.word === word)!;
  function stop() {
    turn.current++;
    if (active.current) {
      active.current.onended = null;
      active.current.stop();
      active.current.disconnect();
      active.current = null;
    }
    play(false);
    confirm(false);
  }
  useEffect(
    () => () => {
      turn.current++;
      if (active.current) {
        active.current.onended = null;
        active.current.stop();
        active.current.disconnect();
      }
      void context.current?.close().catch(() => {});
    },
    [],
  );
  useEffect(() => {
    if (blocked) stop();
  }, [blocked]);
  async function open(file?: File) {
    stop();
    length(0);
    from('0');
    to('');
    report('');
    data.current = null;
    if (!file) return;
    if (!file.size || file.size > 16 * 1024 * 1024) {
      report('请使用不超过 16 MB 的非空音频。');
      return;
    }
    const token = turn.current;
    wait(true);
    try {
      const ctx = (context.current ??= new AudioContext());
      const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
      if (turn.current !== token) return;
      if (!Number.isFinite(decoded.duration) || decoded.duration < 0.001 || decoded.duration > 120)
        throw new Error();
      data.current = decoded;
      const max = Math.floor(decoded.duration * 1000);
      length(max);
      to(String(max));
    } catch {
      if (turn.current === token) report('请选用浏览器支持的音频，时长不超过两分钟。');
    } finally {
      wait(false);
    }
  }
  const decision =
    start.trim() && end.trim() && Number(end) <= duration
      ? readingDecision({ action: 'confirm', word, category, startMs: Number(start), endMs: Number(end) })
      : null;
  async function listen() {
    const ctx = context.current,
      file = data.current;
    if (!ctx || !file || decision?.action !== 'confirm') return;
    stop();
    report('');
    play(true);
    const token = turn.current;
    try {
      await ctx.resume();
      if (turn.current !== token) return;
      const player = ctx.createBufferSource();
      player.buffer = file;
      player.connect(ctx.destination);
      active.current = player;
      player.onended = () => {
        if (turn.current !== token || active.current !== player) return;
        active.current = null;
        player.disconnect();
        play(false);
        confirm(true);
      };
      player.start(0, decision.startMs / 1000, (decision.endMs - decision.startMs) / 1000);
    } catch {
      if (turn.current === token) {
        stop();
        report('无法播放，检查浏览器的声音权限后再试。');
      }
    }
  }
  return (
    <div className="my-3 space-y-2 rounded-xl border border-teal-200/20 p-3">
      <h4 className="font-medium text-teal-100">方言与地名试听</h4>
      <p>使用本机录音核对已保存的词条。录音和文件名留在浏览器，只保存人工确认的类别和区间。</p>
      <label className="block">
        核对词条
        <select
          className={field}
          value={word}
          disabled={busy}
          onChange={(e) => {
            stop();
            pick(e.target.value);
          }}
        >
          {entries.map((item) => (
            <option key={item.word} value={item.word}>
              {item.word} · {item.reading}
              {item.region ? ' · ' + item.region : ''}
              {approved.some((x) => x.word === item.word) ? ' · 已确认' : ''}
            </option>
          ))}
        </select>
      </label>
      {row.example && <p className="break-words">{row.example}</p>}
      {saved ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>
            已确认 · {saved.category} · {saved.startMs}–{saved.endMs} 毫秒
          </span>
          {editable && (
            <button
              type="button"
              className={action}
              disabled={blocked}
              onClick={() => onDecision({ action: 'unlock', word })}
            >
              解锁读音
            </button>
          )}
        </div>
      ) : (
        editable && (
          <fieldset disabled={busy || blocked} className="min-w-0 space-y-2">
            <label className="block">
              类别
              <select
                className={field}
                value={category}
                onChange={(e) => {
                  stop();
                  choose(e.target.value as ApprovedReading['category']);
                }}
              >
                {readingUses.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label className="block">
              本机参考录音
              <input
                className={field}
                type="file"
                accept="audio/*"
                onChange={(e) => open(e.target.files?.[0])}
              />
            </label>
            {duration > 0 && (
              <>
                <p>录音共 {duration} 毫秒</p>
                <div className="grid min-w-0 grid-cols-2 gap-2">
                  <label>
                    起点（毫秒）
                    <input
                      className={field}
                      type="number"
                      min={0}
                      max={duration - 1}
                      value={start}
                      onChange={(e) => {
                        stop();
                        from(e.target.value);
                      }}
                    />
                  </label>
                  <label>
                    终点（毫秒）
                    <input
                      className={field}
                      type="number"
                      min={1}
                      max={duration}
                      value={end}
                      onChange={(e) => {
                        stop();
                        to(e.target.value);
                      }}
                    />
                  </label>
                </div>
                {!decision && <p>请填写有效的毫秒区间，终点需晚于起点。</p>}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={action}
                    disabled={!decision}
                    onClick={playing ? stop : listen}
                  >
                    {playing ? '停止试听' : '试听选段'}
                  </button>
                  <button
                    type="button"
                    className={action}
                    disabled={!heard || !decision || playing}
                    onClick={() => {
                      if (decision) onDecision(decision);
                    }}
                  >
                    确认并锁定读音
                  </button>
                </div>
              </>
            )}
          </fieldset>
        )
      )}
      {blocked && <p>词典更新期间请先保存或撤销改动，再核对读音。</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
