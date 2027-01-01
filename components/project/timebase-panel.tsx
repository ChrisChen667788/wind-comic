'use client';
import { SplicePanel } from './splice-panel';
import { useState, useMemo } from 'react';
import {
  checkReturn,
  convertTimebase,
  legacyBounds,
  names,
  rates,
  warnings,
  ticksPerSecond,
  type EditRate,
  type Lane,
  type LegacyCut,
} from '@/lib/edit-timebase';

const lanes = Object.keys(names) as Lane[];
const button =
  'min-h-10 rounded-lg border border-white/20 px-3 text-xs hover:bg-white/10 disabled:text-white/50';
const seconds = (t: number) => (t / ticksPerSecond).toFixed(6).replace(/\.?0+$/, '') || '0';
export function TimebasePanel({
  cut,
  dirty,
  locked = false,
}: {
  locked?: boolean;
  cut: LegacyCut & { fps?: number };
  dirty: boolean;
}) {
  const [open, toggle] = useState(false);
  const base = (cut.fps === 25 ? '25/1' : cut.fps === 30 ? '30/1' : '24/1') as EditRate;
  return (
    <section
      aria-label="帧率与时基"
      className="cinema-card min-w-0 break-words p-3 text-xs leading-relaxed text-white/85"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-white">帧率与时基 · 项目 {rates[base]} fps</h3>
        <button className={button} aria-expanded={open} onClick={() => toggle(!open)}>
          {open ? '收起转换预览' : '预览时基转换'}
        </button>
      </div>
      {open && <Preview cut={cut} dirty={dirty} base={base} locked={locked} />}
    </section>
  );
}
function Preview({
  cut,
  dirty,
  base,
  locked,
}: {
  locked: boolean;
  cut: LegacyCut;
  dirty: boolean;
  base: EditRate;
}) {
  const [rate, pick] = useState<EditRate>(base);
  const [lane, focus] = useState<Lane>('picture');
  const [problems, filter] = useState(false);
  const [page, show] = useState(0);
  const preview = useMemo(() => {
    try {
      const sheet = convertTimebase(legacyBounds(cut), rate);
      const via = rate === '24000/1001' ? '30000/1001' : '24000/1001';
      const other = checkReturn(sheet, via);
      const flags = warnings(sheet);
      const indexed = new Map(flags.map((f) => [f.lane + f.number, f.issue]));
      return { sheet, via, other, flags, indexed };
    } catch (e) {
      return { error: e instanceof Error ? e.message : '无法转换，请核对时间线。' };
    }
  }, [cut, rate]);
  if (!preview.sheet)
    return (
      <p role="alert" className="text-amber-200">
        {preview.error}
      </p>
    );
  const { sheet, flags, indexed, via, other } = preview;
  const rows = sheet.parts.filter((p) => (problems ? indexed.has(p.lane + p.number) : p.lane === lane));
  const pages = Math.max(1, Math.ceil(rows.length / 10));
  const current = Math.min(pages - 1, page);
  const download = () => {
    const href = URL.createObjectURL(
      new Blob([JSON.stringify({ ...sheet, issues: flags }, null, 2) + '\n'], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = href;
    link.download = 'timebase-' + rate.replace('/', '-') + '.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 60000);
  };
  return (
    <div className="mt-3 space-y-3">
      <p className="text-white/70">
        只换算当前剪辑的时间，不改成片帧率。以片头为 0，片段含起始帧、不含结束边界，遇半帧向后取整。
      </p>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <select
          aria-label="换算帧率"
          value={rate}
          className="min-h-10 min-w-0 rounded-lg border border-white/20 bg-zinc-900 px-2 text-sm text-white"
          onChange={(e) => {
            pick(e.target.value as EditRate);
            show(0);
          }}
        >
          {Object.entries(rates).map(([value, label]) => (
            <option key={value} value={value}>
              {label} fps · {value}
            </option>
          ))}
        </select>
        <button className={button} disabled={dirty} onClick={download}>
          下载时基清单
        </button>
      </div>
      {dirty && <p className="text-amber-200">含未保存的改动，请先保存并核对，再下载。</p>}
      <p role="status" className="text-cyan-200">
        {rate} · {sheet.frames} 帧。按原始时间转换为 {via} 共 {other} 帧，再转回当前帧率，所有边界相同。
      </p>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {lanes.map((key) => {
          const segments = sheet.parts.filter((p) => p.lane === key);
          const start = segments.reduce((n, p) => Math.min(n, p.start), Infinity);
          return (
            <button
              key={key}
              className={button + ' py-2 text-left aria-pressed:border-cyan-200 aria-pressed:bg-cyan-200/10'}
              aria-pressed={!problems && lane === key}
              onClick={() => {
                filter(false);
                focus(key);
                show(0);
              }}
            >
              <span className="block font-semibold">
                {names[key]} · {segments.length} 段
              </span>
              {segments.length ? '从第 ' + start + ' 帧起' : '无片段'}
            </button>
          );
        })}
      </div>
      {flags.length > 0 || problems ? (
        <button
          className={button + ' text-amber-200'}
          aria-pressed={problems}
          onClick={() => {
            filter(!problems);
            show(0);
          }}
        >
          {problems ? '返回轨道' : '查看 ' + flags.length + ' 处边界问题'}
        </button>
      ) : null}
      <SplicePanel sheet={sheet} blocked={dirty || locked} />
      {rows.slice(current * 10, current * 10 + 10).map((p) => (
        <article
          key={p.lane + p.number}
          className="grid gap-1 border-t border-white/10 py-2 tabular-nums md:grid-cols-2"
        >
          <div>
            {names[p.lane]} {p.number}
            {p.muted ? ' · 已静音' : ''} · {seconds(p.inTick)} 至 {seconds(p.outTick)} 秒
          </div>
          <div>
            起始 {p.start} · 末帧 {p.last ?? '无'} · 结束边界 {p.endExclusive} · 共 {p.endExclusive - p.start}{' '}
            帧
          </div>
          {indexed.has(p.lane + p.number) && (
            <p className="text-amber-200">{indexed.get(p.lane + p.number)}</p>
          )}
        </article>
      ))}
      {pages > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <button className={button} disabled={!current} onClick={() => show(current - 1)}>
            上一页
          </button>
          {current + 1} / {pages}
          <button className={button} disabled={current + 1 === pages} onClick={() => show(current + 1)}>
            下一页
          </button>
        </div>
      )}
    </div>
  );
}
