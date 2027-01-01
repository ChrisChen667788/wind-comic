'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RoughSlot } from '@/lib/partial-rough-cut';

const button = 'min-h-10 rounded-lg border border-white/20 px-3 py-2 text-xs disabled:opacity-40';
export function RoughCut({ projectId }: { projectId: string }) {
  const [slots, setSlots] = useState<RoughSlot[]>([]);
  const [index, select] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [request, setRequest] = useState<'idle' | 'busy' | 'ready' | 'error'>('idle');
  const [notice, setNotice] = useState('');
  const player = useRef<HTMLVideoElement>(null);
  const last = useRef(0);
  const current = slots[index];
  const selected = useRef<number | null>(null);
  const refresh = useCallback(async () => {
    const ticket = ++last.current;
    setPlaying(false);
    setRequest('busy');
    setNotice('');
    try {
      const res = await fetch('/api/projects/' + encodeURIComponent(projectId) + '/rough-cut', {
        cache: 'no-store',
      });
      if (!res.ok) throw Error();
      const page = await res.json();
      if (!Array.isArray(page?.slots)) throw Error();
      if (ticket !== last.current) return;
      const slot = page.slots.findIndex((s: RoughSlot) => s.number === selected.current);
      select(Math.max(slot, 0));
      setSlots(page.slots);
      setRequest('ready');
    } catch {
      if (ticket === last.current) {
        setPlaying(false);
        setSlots([]);
        select(0);
        setRequest('error');
      }
    }
  }, [projectId]);
  useEffect(() => {
    void refresh();
    const reconnected = () => void refresh();
    window.addEventListener('online', reconnected);
    return () => {
      last.current++;
      window.removeEventListener('online', reconnected);
    };
  }, [refresh]);
  const advance = useCallback(() => {
    if (index + 1 < slots.length) select(index + 1);
    else {
      setPlaying(false);
      select(0);
      setNotice('本轮粗剪已播完。');
    }
  }, [index, slots.length]);
  useEffect(() => {
    if (current) selected.current = current.number;
  }, [current]);
  useEffect(() => {
    if (!playing || !current) return;
    if (!current.url) {
      const timer = setTimeout(advance, current.seconds * 1000);
      return () => clearTimeout(timer);
    }
    const video = player.current;
    if (!video) return;
    let closed = false;
    void video.play().catch(() => {
      if (!closed && !video.error) {
        setPlaying(false);
        setNotice('浏览器暂停了播放，请再次点击连播。');
      }
    });
    return () => {
      closed = true;
      video.pause();
    };
  }, [playing, current, advance]);
  function jump(n: number) {
    if (n < 0 || n >= slots.length) return;
    setPlaying(false);
    setNotice('');
    select(n);
  }
  const count = slots.filter((x) => x.url).length;
  const busy = request === 'busy';
  return (
    <section aria-label="只读粗剪预览" className="space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">粗剪预览 · 草稿</h3>
        <button type="button" className={button} disabled={busy} onClick={() => void refresh()}>
          {busy ? '读取中…' : '刷新粗剪'}
        </button>
      </div>
      <p className="text-xs text-white/75">按主稿顺序静音连播。缺镜保留计划时长，不会生成或导出成片。</p>
      {request === 'error' && <p role="alert">无法读取粗剪，请检查网络和项目权限。</p>}
      {request === 'ready' && !current && <p>主稿暂无分镜，保存主稿后请刷新。</p>}
      {current && (
        <>
          <p className="text-sm" aria-live="polite">
            可预览 {count} / {slots.length} · 待补 {slots.length - count} · 当前镜头 {current.number}
          </p>
          <div className="relative grid aspect-video w-full place-items-center overflow-hidden rounded-lg bg-black">
            {current.url ? (
              <video
                key={index + '/' + current.revision}
                ref={player}
                muted
                playsInline
                preload="none"
                className="absolute inset-0 h-full w-full object-contain"
                src={current.url}
                onEnded={() => {
                  if (playing) advance();
                }}
                onError={() =>
                  setSlots((prev) =>
                    prev.map((x, i) =>
                      i === index && x === current ? { ...x, url: null, reason: '视频无法播放' } : x,
                    ),
                  )
                }
              />
            ) : (
              <div className="space-y-1 text-center text-white">
                <strong>
                  镜头 {current.number} · {current.reason}
                </strong>
                <p className="text-xs">占位 {current.seconds} 秒</p>
              </div>
            )}
            <span className="absolute left-2 top-2 rounded bg-black/70 px-2 py-1 text-xs text-white">
              草稿 · {index + 1}/{slots.length}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || index === 0}
              className={button}
              onClick={() => jump(index - 1)}
            >
              上一镜
            </button>
            <button
              type="button"
              disabled={busy || (!count && !playing)}
              className={button + ' bg-amber-200 font-medium text-black'}
              onClick={() => {
                setNotice('');
                setPlaying(!playing);
              }}
            >
              {playing ? '暂停' : '静音连播'}
            </button>
            <button
              type="button"
              disabled={busy || index === slots.length - 1}
              className={button}
              onClick={() => jump(index + 1)}
            >
              下一镜
            </button>
          </div>
          {notice && (
            <p role="status" className="text-xs">
              {notice}
            </p>
          )}
          <ol className="grid max-h-56 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-4 lg:grid-cols-6">
            {slots.map((s, i) => (
              <li key={i}>
                <button
                  type="button"
                  aria-current={index === i ? 'step' : undefined}
                  disabled={busy}
                  onClick={() => jump(i)}
                  className={
                    button +
                    ' w-full text-left ' +
                    (index === i ? 'border-amber-200 bg-amber-100/10 ' : '') +
                    (s.url ? '' : ' text-amber-200')
                  }
                >
                  <span className="block">镜头 {s.number}</span>
                  {s.reason || '可预览'}
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
