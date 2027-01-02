'use client';
import { useState, useEffect, useRef, type MouseEvent, type KeyboardEvent } from 'react';
import { getToken } from '@/lib/auth';
import type { FrameRegion } from '@/lib/frame-note';
import {
  regionAt,
  type LandmarkMenu,
  type LandmarkPair,
  type StructureNote,
  type PairKey,
} from '@/lib/landmark-review';

const input = 'rounded-lg border border-white/15 bg-zinc-950 p-2 text-sm block min-w-0 w-full';
const action =
  'rounded-lg px-3 py-2 text-sm bg-amber-100/10 text-amber-100 hover:bg-amber-100/20 disabled:opacity-50 focus-visible:outline';
export function LandmarkReview({ projectId }: { projectId: string }) {
  const [open, toggle] = useState(false);
  return (
    <section className="cinema-card min-w-0 p-4">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 text-left"
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <span>地标外观复核</span>
        <span className="text-xs text-white/60">{open ? '收起' : '对照实景与分镜'}</span>
      </button>
      {open && (
        <Workbench key={projectId} url={'/api/projects/' + encodeURIComponent(projectId) + '/landmarks'} />
      )}
    </section>
  );
}
function Plate({
  name,
  src,
  zoom,
  area,
  onMark,
}: {
  name: string;
  src: string;
  zoom: number;
  area?: FrameRegion;
  onMark?: (r: FrameRegion) => void;
}) {
  const pin = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (area && zoom > 1) pin.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [zoom, area]);
  function click(e: MouseEvent<HTMLButtonElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    onMark?.(
      e.detail
        ? regionAt((100 * (e.clientX - box.left)) / box.width, (100 * (e.clientY - box.top)) / box.height)
        : (area ?? regionAt(50, 50)),
    );
  }
  function keys(e: KeyboardEvent<HTMLButtonElement>) {
    const dir: Record<string, number[]> = {
      ArrowRight: [1, 0],
      ArrowLeft: [-1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const move = dir[e.key];
    if (!move) return;
    e.preventDefault();
    onMark?.(regionAt((area?.x ?? 45) + 5 + move[0], (area?.y ?? 45) + 5 + move[1]));
  }
  return (
    <figure className="min-w-0 space-y-2">
      <figcaption>
        {name}{' '}
        <span className="text-xs text-amber-100">
          {area ? '已标注 · ' + area.x + '%, ' + area.y + '%' : onMark ? '点选位置' : ''}
        </span>
      </figcaption>
      <div className="max-h-96 overflow-auto rounded-lg bg-black/40">
        <button
          type="button"
          aria-label={name + '标注'}
          disabled={!onMark}
          onClick={click}
          onKeyDown={keys}
          className="relative block max-w-none cursor-crosshair focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:cursor-default"
          style={{ width: zoom * 100 + '%' }}
        >
          <img className="block h-auto w-full" draggable={false} src={src} alt={name} />
          {area && (
            <span
              ref={pin}
              className="absolute rounded-sm border-2 border-amber-300 bg-amber-200/20 ring-1 ring-black"
              style={{ left: area.x + '%', top: area.y + '%', width: area.w + '%', height: area.h + '%' }}
            />
          )}
        </button>
      </div>
    </figure>
  );
}
function Workbench({ url }: { url: string }) {
  const [menu, setMenu] = useState<LandmarkMenu>();
  const [location, place] = useState(''),
    [board, select] = useState('');
  const [pair, show] = useState<LandmarkPair>();
  const [reference, markPhoto] = useState<FrameRegion>(),
    [render, markFrame] = useState<FrameRegion>();
  const [comment, describe] = useState(''),
    [zoom, scale] = useState(1);
  const [error, report] = useState(''),
    [busy, wait] = useState(true),
    [saved, success] = useState(false);
  const active = useRef<AbortController | null>(null);
  function reset() {
    show(undefined);
    markPhoto(undefined);
    markFrame(undefined);
    describe('');
    success(false);
    scale(1);
    report('');
  }
  async function run(query: string, done: (data: any) => void, body?: object) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    wait(true);
    report('');
    const token = getToken();
    try {
      const res = await fetch(url + query, {
        method: body ? 'POST' : 'GET',
        headers: {
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
        cache: 'no-store',
      });
      const data = await res.json();
      if (controller.signal.aborted) return;
      if (!res.ok) {
        if (res.status !== 400) reset();
        if ([401, 403, 404].includes(res.status)) setMenu(undefined);
        report(data.message || '暂时无法复核。');
        return;
      }
      done(data);
    } catch {
      if (!controller.signal.aborted) report('暂时无法核对画面，请稍后重试。');
    } finally {
      if (active.current === controller) {
        active.current = null;
        wait(false);
      }
    }
  }
  function refresh() {
    reset();
    setMenu(undefined);
    void run('', (v: LandmarkMenu) => {
      setMenu(v);
      place(v.places[0]?.location ?? '');
      select(v.boards[0]?.board ?? '');
    });
  }
  useEffect(() => {
    refresh();
    return () => active.current?.abort();
  }, [url]);
  function open(note?: StructureNote) {
    const target = note ?? menu?.places.find((p) => p.location === location);
    if (!target) return;
    const key: PairKey = {
      location: target.location,
      revision: target.revision,
      board: note?.board ?? board,
    };
    reset();
    void run('?' + new URLSearchParams({ ...key, revision: String(key.revision) }), (v: LandmarkPair) => {
      if (note && v.anchor.binding !== note.binding) {
        report('画面版本已变化，旧标注仅供追溯。请重新比对。');
        return;
      }
      place(key.location);
      select(key.board);
      show(v);
      markPhoto(note?.reference);
      markFrame(note?.render);
      describe(note?.comment ?? '');
    });
  }
  function save() {
    if (!pair || !render || !reference || !menu || !comment.trim()) return;
    void run(
      '',
      (v: StructureNote) => {
        setMenu({ ...menu, notes: [v, ...menu.notes] });
        success(true);
        describe('');
      },
      { ...pair.anchor, reference, render, comment },
    );
  }
  const editable = !!menu?.editable && !busy;
  const unchanged =
    pair &&
    menu?.notes.some(
      (n) =>
        n.binding === pair.anchor.binding &&
        n.comment === comment.trim() &&
        n.reference.x === reference?.x &&
        n.reference.y === reference.y &&
        n.reference.w === reference.w &&
        n.reference.h === reference.h &&
        n.render.x === render?.x &&
        n.render.y === render.y &&
        n.render.w === render.w &&
        n.render.h === render.h,
    );
  return (
    <div className="mt-4 min-w-0 space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={action} onClick={refresh} disabled={busy}>
          刷新
        </button>
        <span role="status" className="text-xs text-white/75">
          {busy ? '正在核对…' : saved ? '已保存两处标注。' : '仅展示有授权的实景与本地分镜。'}
        </span>
      </div>
      {menu &&
        (menu.places.length && menu.boards.length ? (
          <div className="grid min-w-0 gap-2 md:grid-cols-[1fr_1fr_auto] md:items-end">
            <label className="min-w-0">
              景点参考
              <select
                className={input}
                disabled={busy}
                value={location}
                onChange={(e) => {
                  reset();
                  place(e.target.value);
                }}
              >
                {menu.places.map((p) => (
                  <option key={p.location} value={p.location}>
                    {p.title} · v{p.revision}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0">
              生成画面
              <select
                className={input}
                disabled={busy}
                value={board}
                onChange={(e) => {
                  reset();
                  select(e.target.value);
                }}
              >
                {menu.boards.map((b) => (
                  <option key={b.board} value={b.board}>
                    镜头 {b.shot} · v{b.version} · 图 {b.slot}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className={action} disabled={busy} onClick={() => open()}>
              并排比对
            </button>
          </div>
        ) : (
          <p>请先保存景点资料卡，并在素材授权中为本地分镜登记至少内部审片权限。</p>
        ))}
      {error && (
        <p role="alert" className="text-amber-100">
          {error}
        </p>
      )}
      {pair && (
        <>
          <div role="group" aria-label="两图缩放" className="flex flex-wrap gap-2">
            {[1, 2, 4].map((k) => (
              <button
                type="button"
                key={k}
                aria-pressed={zoom === k}
                className={action + ' aria-pressed:ring-1'}
                onClick={() => scale(k)}
              >
                {k}×
              </button>
            ))}
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <Plate
              name="实景"
              src={pair.reference}
              area={reference}
              zoom={zoom}
              onMark={
                editable
                  ? (r) => {
                      markPhoto(r);
                      success(false);
                    }
                  : undefined
              }
            />
            <Plate
              name="分镜"
              src={pair.render}
              area={render}
              zoom={zoom}
              onMark={
                editable
                  ? (r) => {
                      markFrame(r);
                      success(false);
                    }
                  : undefined
              }
            />
          </div>
          {menu?.editable && (
            <>
              <p className="text-xs text-white/70">
                在两张图上分别点选对应结构，可用方向键微调。放大后可独立滚动。
              </p>
              <label className="block">
                偏差说明
                <input
                  className={input}
                  value={comment}
                  disabled={busy}
                  placeholder="例如，桥拱少了一个"
                  maxLength={180}
                  onChange={(e) => {
                    describe(e.target.value);
                    success(false);
                  }}
                />
              </label>
              <button
                type="button"
                className={action}
                disabled={busy || unchanged || !comment.trim() || !reference || !render}
                onClick={save}
              >
                {unchanged ? '已记录此标注' : '保存标注'}
              </button>
            </>
          )}
        </>
      )}
      {menu && menu.notes.length > 0 && (
        <div className="max-h-64 space-y-2 overflow-auto">
          <h4>复核记录</h4>
          {menu.notes.map((n) => (
            <button
              type="button"
              className="block w-full rounded-lg bg-white/5 p-3 text-left break-words hover:bg-white/10"
              key={n.id}
              onClick={() => open(n)}
              disabled={busy}
            >
              <span className="block text-xs text-white/70">
                {n.title} v{n.revision} · 镜头 {n.shot} v{n.version} · 图 {n.slot}
              </span>
              {n.comment} · 定位标注
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
