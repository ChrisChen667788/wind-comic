'use client';
import { useMemo, useRef, useState } from 'react';
import { originalCut, planSplice, editList, tracks, type Cut, type TrimPlan } from '@/lib/timeline-splice';
import { TimelineHistory } from '@/lib/timeline-history';
import { names, type Lane, type Sheet } from '@/lib/edit-timebase';
const button =
  'min-h-10 rounded-lg border border-white/20 px-3 text-xs hover:bg-white/10 disabled:text-white/40 aria-pressed:bg-cyan-100/15 aria-pressed:text-cyan-100';
const field = 'min-w-0 min-h-10 w-full rounded-lg border border-white/20 bg-zinc-900 px-2 text-sm text-white';
export function SplicePanel({ sheet, blocked }: { sheet: Sheet; blocked: boolean }) {
  const [open, toggle] = useState(false);
  return (
    <section aria-label="插入与覆盖" className="min-w-0 border-t border-white/15 pt-3">
      <button className={button} aria-expanded={open} onClick={() => toggle(!open)}>
        {open ? '收起试排' : '试排插入与覆盖'}
      </button>
      {open && <Session sheet={sheet} blocked={blocked} />}
    </section>
  );
}
type SessionState = { cut: Cut; locked: Lane[] };
function Session({ sheet, blocked }: { sheet: Sheet; blocked: boolean }) {
  const [basis, reset] = useState(sheet);
  const [key, next] = useState(0);

  if (sheet !== basis)
    return (
      <div className="space-y-2">
        <p className="text-amber-200">时基或时间线已变化，请重新试排。</p>
        <button
          className={button}
          onClick={() => {
            reset(sheet);
            next((k) => k + 1);
          }}
        >
          使用当前时间线重新试排
        </button>
      </div>
    );
  if (sheet.parts.some((p) => p.last === null))
    return <p className="text-amber-200">请先处理转换后消失的片段。</p>;
  return (
    <>
      {blocked && <p className="mt-3 text-amber-200">请先保存时间线，等待协作锁释放后再试排。</p>}
      <fieldset disabled={blocked} className="min-w-0">
        <Editor key={key} sheet={sheet} />
      </fieldset>
    </>
  );
}
function Editor({ sheet }: { sheet: Sheet }) {
  const source = useMemo(() => originalCut(sheet), [sheet]);
  const options = useMemo(() => source.parts.filter((p) => p.track === 'picture'), [source]);
  const history = useRef(
    new TimelineHistory<SessionState>(Math.max(2, Math.min(50, Math.floor(200000 / source.parts.length)))),
  );
  const [state, commit] = useState<SessionState>({ cut: source, locked: [] });
  const [shot, pick] = useState(options[0].number);
  const [at, setAt] = useState(String(options[1]?.start ?? 0));
  const [mode, change] = useState<TrimPlan['mode']>('insert');
  const [note, say] = useState('');
  const [lane, focus] = useState<Lane>('picture');
  const [offset, scroll] = useState(0);
  const preview = useMemo(() => {
    try {
      return planSplice(source, state.cut, {
        mode,
        shot,
        at: /^\d+$/.test(at) ? Number(at) : NaN,
        locked: state.locked,
      });
    } catch (e) {
      return e instanceof Error ? e.message : '无法试排。';
    }
  }, [source, state, shot, at, mode]);
  const save = (current: SessionState) => {
    history.current.push(state);
    commit(current);
    scroll(0);
  };
  function restore(forward: boolean) {
    const target = forward ? history.current.redo(state) : history.current.undo(state);
    if (target) {
      commit(target);
      say(forward ? '已重做上次操作。' : '已撤销上次操作。');
      scroll(0);
    }
  }
  const download = () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(editList(sheet, state.cut), null, 2) + '\n'], { type: 'application/json' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'splice.json';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  const draft = state.cut.parts.filter((p) => p.track === lane);
  const page = Math.min(offset, Math.max(0, Math.ceil(draft.length / 8) - 1));
  return (
    <div className="mt-3 space-y-3">
      <p className="text-white/70">
        复制原时间线的一个镜头及同期片段，比较修改前后的切点。只在本页试排，关闭面板或切换时基会清空草稿。请先下载切点清单。
      </p>
      <div className="flex flex-wrap gap-2">
        <button className={button} aria-pressed={mode === 'insert'} onClick={() => change('insert')}>
          波纹插入
        </button>
        <button className={button} aria-pressed={mode === 'overwrite'} onClick={() => change('overwrite')}>
          原位覆盖
        </button>
      </div>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <label className="min-w-0">
          原片镜头
          {options.length > 200 ? (
            <input
              className={field}
              type="number"
              min={1}
              value={shot || ''}
              onChange={(e) => pick(Number(e.target.value))}
            />
          ) : (
            <select className={field} value={shot} onChange={(e) => pick(Number(e.target.value))}>
              {options.map((p) => (
                <option key={p.number} value={p.number}>
                  镜 {p.number} · {p.end - p.start} 帧
                </option>
              ))}
            </select>
          )}
        </label>
        <label className="min-w-0">
          放置帧
          <input
            className={field}
            type="number"
            min="0"
            max={state.cut.length}
            step="1"
            value={at}
            onChange={(e) => setAt(e.target.value)}
          />
        </label>
      </div>
      <fieldset className="flex min-w-0 flex-wrap gap-3">
        <legend className="mb-1 text-white/75">锁定后保留当前轨道的每个切点</legend>
        {tracks.map((k) => (
          <label key={k} className="flex min-h-9 items-center gap-1">
            <input
              type="checkbox"
              checked={state.locked.includes(k)}
              onChange={(e) => {
                save({
                  ...state,
                  locked: e.target.checked ? [...state.locked, k] : state.locked.filter((l) => l !== k),
                });
                say('');
              }}
            />
            锁定{names[k]}
          </label>
        ))}
      </fieldset>
      {typeof preview === 'string' ? (
        <p className="text-amber-200">{preview}</p>
      ) : (
        <>
          <p className="text-cyan-200">
            拟放在第 {Number(at)} 至 {preview.stop - 1} 帧 · 全片 {state.cut.length} → {preview.cut.length} 帧
          </p>
          <CompareTracks before={state.cut} after={preview.cut} at={Number(at)} stop={preview.stop} />
          <div className="space-y-1">
            {preview.stats.map((r) => (
              <p key={r.track}>
                {names[r.track]} ·{' '}
                {r.fixed
                  ? '已锁定，保持原位'
                  : '后移 ' +
                    r.shifted +
                    ' · 分切 ' +
                    r.split +
                    ' · 移除 ' +
                    r.removed +
                    ' · 加入 ' +
                    r.added}
              </p>
            ))}
          </div>
          <button
            className={button + ' text-cyan-200'}
            onClick={() => {
              save({ ...state, cut: preview.cut });
              say(
                (mode === 'insert' ? '已插入' : '已覆盖') +
                  '第 ' +
                  Number(at) +
                  ' 至 ' +
                  (preview.stop - 1) +
                  ' 帧。',
              );
            }}
          >
            加入试排
          </button>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={!history.current.canUndo()} onClick={() => restore(false)}>
          撤销试排
        </button>
        <button className={button} disabled={!history.current.canRedo()} onClick={() => restore(true)}>
          重做试排
        </button>
        <button className={button} onClick={download}>
          下载当前切点
        </button>
      </div>
      <p role="status" className="text-white">
        {note} 当前试排共 {state.cut.length} 帧
      </p>
      <select
        aria-label="查看试排轨道"
        className={field}
        value={lane}
        onChange={(e) => {
          focus(e.target.value as Lane);
          scroll(0);
        }}
      >
        {tracks.map((k) => (
          <option value={k} key={k}>
            {names[k]} · 当前切点
          </option>
        ))}
      </select>
      {!draft.length && <p>此轨道没有片段。</p>}
      {draft.slice(page * 8, page * 8 + 8).map((p, i) => (
        <p key={i} className="break-words tabular-nums">
          {names[lane]} {p.number} · 第 {p.start} 至 {p.end - 1} 帧 · 源片从 {p.offset} 起
          {p.muted ? ' · 已静音' : ''}
        </p>
      ))}
      {draft.length > 8 && (
        <div className="flex flex-wrap gap-2">
          <button className={button} disabled={!page} onClick={() => scroll(page - 1)}>
            上组切点
          </button>
          <button
            className={button}
            disabled={(page + 1) * 8 >= draft.length}
            onClick={() => scroll(page + 1)}
          >
            下组切点
          </button>
        </div>
      )}
    </div>
  );
}

// Keep the preview bounded even for long cuts. Show the exact frame numbers below.
function CompareTracks({ before, after, at, stop }: { before: Cut; after: Cut; at: number; stop: number }) {
  const extent = Math.max(
    before.length,
    after.length,
    ...[before, after].map((c) => c.parts.reduce((v, p) => Math.max(v, p.end), 0)),
  );
  const left = (frame: number) => (frame / extent) * 600;
  const colors = { picture: '#67e8f9', subtitle: '#fde68a', narration: '#c4b5fd', bgm: '#86efac' };
  return (
    <figure className="space-y-2 rounded-lg bg-white/5 p-2">
      <figcaption className="text-white/75">每轨上行是当前切点，下行是试排预览。白框为放置范围。</figcaption>
      {tracks.map((track) => (
        <div className="flex items-center gap-2" key={track}>
          <span className="shrink-0">{names[track]}</span>
          <svg
            aria-hidden="true"
            viewBox="0 0 600 30"
            preserveAspectRatio="none"
            className="h-7 min-w-0 flex-1"
          >
            {[before, after].map((c, i) => {
              const visible = new Map<number, { end: number; start: number; muted: boolean }>();
              for (const part of c.parts) {
                if (part.track !== track) continue;
                const start = left(part.start),
                  end = left(part.end),
                  key = Math.floor(start);
                const old = visible.get(key);
                if (!old || old.end < end) visible.set(key, { start, end, muted: part.muted });
              }
              return (
                <g key={i} transform={'translate(0,' + (i ? 17 : 2) + ')'}>
                  <rect width={left(c.length)} height={11} fill="#374151" />
                  {Array.from(visible.entries()).map(([key, p], j) => (
                    <rect
                      key={key}
                      x={p.start}
                      width={Math.max(0.7, p.end - p.start - 1)}
                      height={11}
                      rx={2}
                      fill={colors[track]}
                      opacity={p.muted ? 0.2 : j % 2 ? 0.55 : 0.92}
                    />
                  ))}
                </g>
              );
            })}
            <rect
              x={left(at)}
              y={0.75}
              width={left(stop - at)}
              height={28.5}
              stroke="white"
              strokeWidth={1.5}
              fill="white"
              fillOpacity={0.1}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        </div>
      ))}
    </figure>
  );
}
