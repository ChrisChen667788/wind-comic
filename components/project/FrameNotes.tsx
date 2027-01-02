'use client';
import {FrameReviewPanel} from './FrameReviewPanel';
import { useEffect, useRef, useState } from 'react';
import { getToken } from '@/lib/auth';
import type { FrameNote, FrameRegion, PinnedFrame } from '@/lib/frame-note';
type Choice = { ref: string; version: number };
type Inventory = { choices: Choice[]; notes: FrameNote[] };
const style = 'rounded border border-white/25 px-2 py-1 hover:bg-white/10 disabled:opacity-40';
const initial = { x: 30, y: 30, w: 40, h: 40 };
function Snapshot({ frame, area }: { frame: PinnedFrame; area: FrameRegion }) {
  return (
    <figure className="max-w-sm">
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          className="block w-full"
          src={frame.image}
          alt={'视频版本 ' + frame.version + '，源帧 ' + frame.ordinal}
        />
        <span
          className="pointer-events-none absolute border-2 border-amber-300 bg-amber-300/10"
          style={{ left: area.x + '%', top: area.y + '%', width: area.w + '%', height: area.h + '%' }}
        />
      </div>
      <figcaption className="mt-1 font-mono text-[11px]">
        版本 {frame.version} · 源帧 #{frame.ordinal} · {frame.seconds.toFixed(3)} 秒
      </figcaption>
    </figure>
  );
}
export function FrameNotes({ projectId, shot, at }: { projectId: string; shot: number; at?: number }) {
  const [list, setList] = useState<Inventory>();
  const [frame, setFrame] = useState<PinnedFrame>();
  const [ref, setRef] = useState('');
  const [area, setArea] = useState<FrameRegion>(initial);
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/frame-notes';
  async function call<T>(query: string, payload?: unknown): Promise<T> {
    const t = getToken();
    const r = await fetch(url + query, {
      method: payload ? 'POST' : 'GET',
      headers: { ...(t ? { Authorization: 'Bearer ' + t } : {}), 'Content-Type': 'application/json' },
      body: payload ? JSON.stringify(payload) : undefined,
      cache: 'no-store',
    });
    const data = await r.json();
    if (!r.ok) throw Error(data.message || '批注请求失败。');
    return data;
  }
  const controls=useRef<HTMLFieldSetElement>(null);
  const origin=useRef<HTMLElement|null>(null);
  useEffect(()=>{
    if(busy)return;
    const trigger=origin.current;
    origin.current=null;
    if(!trigger?.isConnected||!trigger.closest('details[open]')||document.activeElement!==document.body)return;
    // Disabled controls lose focus while the snapshot is loaded. Only restore it if the reader hasn't moved.
    if(trigger.matches(':disabled')) controls.current?.querySelector('textarea')?.focus();
    else trigger.focus();
  },[busy]);
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    origin.current=controls.current?.contains(document.activeElement)?document.activeElement as HTMLElement:null;
    setBusy(true);
    setStatus('');
    try {
      await fn();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : '请稍后重试。');
    } finally {
      setBusy(false);
    }
  }
  function load() {
    return run(async () => {
      const next = await call<Inventory>('?shot=' + shot);
      setList(next);
      setRef(next.choices[0]?.ref ?? '');
      setFrame(undefined);
    });
  }
  function seek(ordinal?: number) {
    return run(async () => {
      const query = new URLSearchParams({
        shot: String(shot),
        ref,
        ...(ordinal == null ? { at: String(at ?? 0) } : { frame: String(ordinal) }),
      });
      const next = await call<PinnedFrame>('?' + query);
      if (frame && next.revision !== frame.revision) {
        setFrame(undefined);
        setStatus('视频已变化，请重新选帧。');
        return;
      }
      setFrame(next);
    });
  }
  function post() {
    return run(async () => {
      if (!list || !frame) return;
      const note = await call<FrameNote>('', {
        ref,
        shot,
        area,
        request: text,
        ordinal: frame.ordinal,
        revision: frame.revision,
      });
      setList({ ...list, notes: [note, ...list.notes].slice(0, 40) });
      setText('');
      setStatus('已保存画面和修改要求。');
    });
  }
  return (
    <details
      className="mb-3 rounded border border-white/15 p-3 text-xs text-white"
      onToggle={(e) => {
        if (e.currentTarget.open && !list) void load();
      }}
    >
      <summary className="cursor-pointer font-medium text-amber-300">逐帧批注 · 标出需要修改的区域</summary>
      <p role="status" className="my-2 text-amber-200">
        {busy ? '正在读取…' : status}
      </p>
      <fieldset ref={controls} disabled={busy} className="min-w-0 space-y-3">
        <button type="button" onClick={() => load()} className={style}>
          刷新版本与批注
        </button>
        {list &&
          (!list.choices.length ? (
            <p>暂无本地视频，可查看历史批注。</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                <select
                  className="rounded bg-neutral-800 p-1"
                  aria-label="视频版本"
                  value={ref}
                  onChange={(e) => {
                    setRef(e.target.value);
                    setFrame(undefined);
                    setArea(initial);
                  }}
                >
                  {list.choices.map((c, i) => (
                    <option key={c.ref} value={c.ref}>
                      版本 {c.version} · 候选 {i + 1}
                    </option>
                  ))}
                </select>
                <button type="button" onClick={() => seek()} className={style}>
                  {at == null ? '读取首帧' : '定位到选区起点'}
                </button>
              </div>
              {frame && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <Snapshot frame={frame} area={area} />
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={frame.ordinal === 0}
                        onClick={() => seek(frame.ordinal - 1)}
                        className={style}
                      >
                        上一帧
                      </button>
                      <button
                        type="button"
                        disabled={frame.ordinal >= frame.count - 1}
                        onClick={() => seek(frame.ordinal + 1)}
                        className={style}
                      >
                        下一帧
                      </button>
                    </div>
                  </div>
                  <div className="space-y-2">
                    {(['x', 'y', 'w', 'h'] as const).map((k, i) => (
                      <label key={k} className="flex items-center gap-2">
                        {['左距', '顶距', '宽度', '高度'][i]}
                        <input
                          className="min-w-0 flex-1 accent-amber-300"
                          type="range"
                          min={i < 2 ? 0 : 1}
                          max={100 - area[(['w', 'h', 'x', 'y'] as const)[i]]}
                          value={area[k]}
                          onChange={(e) => setArea({ ...area, [k]: Number(e.target.value) })}
                        />
                        <span className="w-9">{area[k]}%</span>
                      </label>
                    ))}
                    <textarea
                      value={text}
                      aria-label="修改要求"
                      placeholder="说明框内需要怎样调整"
                      onChange={(e) => setText(e.target.value)}
                      className="w-full rounded border border-white/20 bg-black/40 p-2"
                      maxLength={500}
                    />
                    <button type="button" className={style} onClick={() => post()} disabled={!text.trim()}>
                      保存逐帧批注
                    </button>
                  </div>
                </div>
              )}
            </>
          ))}
        {list && (
          <section>
            <h3 className="mb-2">镜头 {shot} · 最多 40 条批注，待处理优先</h3>
            {!list.notes.length && <p>暂无批注。</p>}
            {list.notes.map((n) => (
              <article key={n.id} className="mb-3 space-y-1 border-t border-white/15 pt-3">
                <p>
                  {new Date(n.created).toLocaleString('zh-CN')} ·{' '}
                  {frame?.revision === n.frame.revision ? '批注与上方选帧来自同一份视频' : '批注创建时的画面'}
                </p>
                <FrameReviewPanel projectId={projectId} note={n} Snapshot={Snapshot} />
                <p className="whitespace-pre-wrap break-words">{n.request}</p>
              </article>
            ))}
          </section>
        )}
      </fieldset>
    </details>
  );
}
