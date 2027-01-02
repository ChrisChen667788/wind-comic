'use client';
import { useRef, useState, type PointerEvent } from 'react';
import type { Screening } from '@/lib/screening';
import {
  appendMark,
  screenTime,
  swipeDirection,
  type ReviewMark,
  type TouchPoint,
} from '@/lib/screening-gestures';

const action =
  'min-h-11 min-w-0 rounded-lg border border-white/15 bg-zinc-900 px-2 py-2 text-sm text-white focus-visible:outline focus-visible:outline-amber-200 disabled:opacity-45';
function point(e: PointerEvent): TouchPoint {
  return { id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp };
}
type Clips = Screening['clips'];
// A new invitation must never inherit the previous screening's marks or position.
export function ScreeningPlayer({ screening }: { screening: Screening }) {
  const [session, setSession] = useState({ value: screening, key: 0 });
  if (session.value !== screening) {
    setSession({ value: screening, key: session.key + 1 });
    return null;
  }
  return screening.clips.length ? (
    <Player key={session.key} clips={screening.clips} />
  ) : (
    <p role="status">没有可播放的镜头。</p>
  );
}
function Player({ clips }: { clips: Clips }) {
  const [index, select] = useState(0);
  const [marks, setMarks] = useState<ReviewMark[]>([]);
  const [note, say] = useState('');
  const [playing, play] = useState(false);
  const [ready, allow] = useState(false);
  const video = useRef<HTMLVideoElement | null>(null);
  const drag = useRef<TouchPoint | null>(null);
  const positions = useRef(new Map<number, number>());
  const clip = clips[index];
  function seek(el: HTMLVideoElement, seconds: number) {
    try {
      el.currentTime = Math.max(0, Math.min(seconds, el.duration));
    } catch {
      say('暂时无法定位，请在进度条上选择时间。');
    }
  }
  function change(next: number, ms?: number) {
    if (!Number.isInteger(next) || next < 0 || next >= clips.length) return;
    const el = video.current;
    el?.pause();
    say('');
    if (next === index) {
      if (el && ms != null) seek(el, ms / 1000);
      return;
    }
    if (el && el.readyState >= 1) positions.current.set(index, el.currentTime);
    if (ms != null) positions.current.set(next, ms / 1000);
    play(false);
    allow(false);
    select(next);
  }
  function mark() {
    const el = video.current;
    if (!el || el.readyState < 1) return;
    el.pause();
    const list = appendMark(marks, index, el.currentTime);
    if (list === marks) {
      say('此处已标记。');
      return;
    }
    setMarks(list);
    say('已标记镜头 ' + clip.shot + ' · ' + screenTime(list[list.length - 1].ms));
  }
  function undo() {
    const last = marks[marks.length - 1];
    if (!last) return;
    setMarks(marks.slice(0, -1));
    say('已撤销镜头 ' + clips[last.index].shot + ' · ' + screenTime(last.ms) + ' 的标记');
  }
  return (
    <div className="min-w-0 space-y-2 rounded-xl border border-white/10 bg-zinc-950 p-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <label className="min-w-0 flex-1">
          <span className="sr-only">选择审片镜头</span>
          <select
            className="min-h-11 w-full min-w-0 rounded-lg bg-zinc-900 px-2 text-sm"
            value={index}
            onChange={(e) => change(Number(e.target.value))}
          >
            {clips.map((c, i) => (
              <option key={i} value={i}>
                镜头 {c.shot} · 版本 {c.version}
              </option>
            ))}
          </select>
        </label>
        <span className="text-sm tabular-nums text-white/75" aria-live="polite" aria-atomic="true">
          <span className="sr-only">镜头 {clip.shot}，</span>
          {index + 1} / {clips.length}
        </span>
      </div>
      <video
        key={index}
        ref={video}
        controls
        playsInline
        controlsList="nodownload"
        preload="metadata"
        aria-label={'镜头 ' + clip.shot}
        className="w-full max-h-[min(48dvh,34rem)] rounded-lg bg-black"
        src={'data:video/mp4;base64,' + clip.video}
        onPlay={() => play(true)}
        onPause={() => play(false)}
        onEnded={() => play(false)}
        onError={() => {
          allow(false);
          play(false);
          say('本镜无法播放，可切换其他镜头。');
        }}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          if (el !== video.current) return;
          allow(true);
          const saved = positions.current.get(index);
          if (saved != null) seek(el, saved);
        }}
      />
      <div className="grid grid-cols-3 gap-2">
        <button type="button" disabled={!index} className={action} onClick={() => change(index - 1)}>
          上一镜
        </button>
        <button
          type="button"
          className={action + ' !bg-amber-200 !text-black'}
          disabled={!ready}
          onClick={() => {
            const el = video.current;
            if (!el) return;
            if (!el.paused) {
              el.pause();
              return;
            }
            el.play().catch(() => {
              if (el === video.current) say('请点画面中的播放按钮。');
            });
          }}
        >
          {playing ? '暂停' : '播放'}
        </button>
        <button
          type="button"
          className={action}
          disabled={index === clips.length - 1}
          onClick={() => change(index + 1)}
        >
          下一镜
        </button>
      </div>
      {clips.length > 1 && (
        <div
          data-swipe="shots"
          className="grid min-h-11 select-none place-items-center rounded-lg bg-white/5 text-xs text-white/75"
          style={{ touchAction: 'pan-y pinch-zoom' }}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0 || drag.current) {
              drag.current = null;
              return;
            }
            drag.current = point(e);
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onPointerUp={(e) => {
            const move = swipeDirection(drag.current, point(e));
            drag.current = null;
            if (move) change(index + move);
          }}
        >
          ← 在此左右滑动切镜 →
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className={action} disabled={!ready} onClick={mark}>
          标记此处
        </button>
        <button type="button" className={action} disabled={!marks.length} onClick={undo}>
          撤销上个标记
        </button>
      </div>
      <div role="status" className="min-h-5 text-xs text-amber-200">
        {note}
      </div>
      <p className="text-xs text-white/65">标记仅自己可见，刷新或关闭后清除。</p>
      {!!marks.length && (
        <ol aria-label="本次标记" className="max-h-56 divide-y divide-white/10 overflow-y-auto">
          {marks.map((m, i) => (
            <li key={i}>
              <button
                type="button"
                className="min-h-11 w-full text-left text-sm tabular-nums text-amber-100"
                onClick={() => change(m.index, m.ms)}
              >
                镜头 {clips[m.index].shot} · {screenTime(m.ms)}　定位
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
