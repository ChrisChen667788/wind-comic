'use client';
import { useEffect, useRef, useState } from 'react';
import { strToU8, zipSync } from 'fflate';
import { readingProfiles, type ReadingLanguage } from '@/lib/subtitle-speed';
import { noticeLayout, type Notice } from '@/lib/notice-layout';
import type { Preview, Layout } from '@/lib/subtitle-mask';

const field = 'mt-1 block min-h-10 w-full min-w-0 rounded-lg border border-white/15 bg-zinc-900 px-2';
type Props = {
  track: Layout | null;
  preview: Preview;
  total: number;
  canExport: boolean;
  locate: (id: string) => void;
};
type Output = {
  doc: Notice;
  track: Layout;
  preview: Preview;
  total: number;
  canvas: HTMLCanvasElement;
  layout: Extract<ReturnType<typeof noticeLayout>, { ok: true }>;
};
export function paintTextLayer(doc: Notice, preview: Preview, track: Layout, total: number) {
  const canvas = document.createElement('canvas');
  const { w, h } = track;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error();
  ctx.font = '600 ' + doc.size + 'px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const layout = noticeLayout(doc, preview, track, total, (line) => {
    const metrics = ctx.measureText(line);
    return {
      width: Math.max(metrics.width, metrics.actualBoundingBoxLeft * 2, metrics.actualBoundingBoxRight * 2),
      above: metrics.actualBoundingBoxAscent,
      below: metrics.actualBoundingBoxDescent,
    };
  });
  if (!layout.ok) return layout.message;
  const { box, lines, step, pad, above } = layout;
  ctx.fillStyle = '#10171f';
  ctx.fillRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
  ctx.fillStyle = '#fff';
  for (const [i, line] of lines.entries()) {
    ctx.fillText(line, (box.left + box.right) / 2, box.top + pad + above + step * i);
  }
  const pixels = ctx.getImageData(0, 0, w, h).data;
  let ink = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const offset = (y * w + x) * 4;
      if (pixels[offset + 3] === 0) continue;
      if (x < box.left || x >= box.right || y < box.top || y >= box.bottom)
        return '文字越界，请核对字体或字号。';
      if (pixels[offset] > 150) ink++;
    }
  if (!ink) return '未检测到可见文字，请核对字体。';
  return { doc, track, preview, total, canvas, layout };
}
export function NoticeLayoutPanel({ track, preview, total, canExport, locate }: Props) {
  const [open, expand] = useState(false);
  const [doc, set] = useState<Notice>({
    text: '',
    duration: Math.min(4, total),
    start: 0,
    size: 34,
    language: 'zh',
    bottom: false,
  });
  const [result, put] = useState<Output | string>('');
  const [saved, say] = useState('');
  const image = useRef<HTMLCanvasElement>(null);
  const crop = useRef<HTMLCanvasElement>(null);
  const update = (changes: Partial<Notice>) => {
    say('');
    set((x) => ({ ...x, ...changes }));
  };
  const current =
    track &&
    typeof result !== 'string' &&
    result.doc === doc &&
    result.track === track &&
    result.preview === preview &&
    result.total === total
      ? result
      : null;
  useEffect(() => {
    say('');
    put('');
    if (!open || !track) return;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        await document.fonts?.ready;
        if (live) put(paintTextLayer(doc, preview, track, total));
      } catch {
        if (live) put('无法核对文字，请检查浏览器的字体与画布支持。');
      }
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [doc, open, preview, track, total]);
  useEffect(() => {
    const canvas = image.current;
    if (!canvas || !current) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { w, h } = current.track,
      { mask } = current.preview;
    ctx.fillStyle = '#384857';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#88622d';
    ctx.fillRect(0, 0, w, (h * mask.top) / 100);
    ctx.fillRect(w * (1 - mask.right / 100), 0, (w * mask.right) / 100, h);
    ctx.fillRect(0, h * (1 - mask.bottom / 100), w, (h * mask.bottom) / 100);
    ctx.drawImage(current.canvas, 0, 0);
    const bounds = current.layout.box;
    if (crop.current) {
      const raw = crop.current;
      raw.width = bounds.right - bounds.left;
      raw.height = bounds.bottom - bounds.top;
      raw.getContext('2d')?.drawImage(current.canvas, -bounds.left, -bounds.top);
    }
    const { time } = current.layout;
    for (const row of current.track.rows) {
      if (!row.frames || row.frames.first > time.last || row.frames.last < time.first) continue;
      ctx.strokeStyle = current.layout.hits.includes(row) ? '#ff5e65' : '#64d6d1';
      ctx.lineWidth = 4;
      for (const { box } of row.lines)
        ctx.strokeRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
    }
  }, [current]);
  function download() {
    if (!canExport || !current || current.layout.hits.length) return;
    try {
      const { layout, canvas } = current;
      const png = canvas.toDataURL('image/png');
      if (!png.startsWith('data:image/png;base64,')) throw new Error();
      const file = Uint8Array.from(atob(png.split(',')[1]), (v) => v.charCodeAt(0));
      const timing = {
        version: 1,
        width: canvas.width,
        height: canvas.height,
        fps: preview.fps,
        startFrame: layout.time.first,
        endFrameExclusive: layout.time.last + 1,
        minimumFrames: layout.need,
        box: layout.box,
        mask: preview.mask,
        language: doc.language,
        platform: preview.platform,
        review: 'manual',
      };
      const zip = zipSync(
        { 'notice.png': file, 'timing.json': strToU8(JSON.stringify(timing, null, 2)) },
        { level: 0 },
      );
      const link = document.createElement('a'),
        url = URL.createObjectURL(new Blob([new Uint8Array(zip)], { type: 'application/zip' }));
      link.href = url;
      link.download = 'notice-' + canvas.width + 'x' + canvas.height + '-' + preview.fps + 'fps.zip';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      say('已请求下载。请在成片中检查实际字体、时长和遮挡。');
    } catch {
      say('未能生成图层包，请重试。');
    }
  }
  return (
    <details
      className="my-3 min-w-0 rounded-lg border border-white/15 p-3"
      onToggle={(e) => {
        if (e.currentTarget === e.target) expand(e.currentTarget.open);
      }}
    >
      <summary className="cursor-pointer font-medium">免责声明排版 · 必留文字</summary>
      <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <p>沿用上方画幅、帧率与遮挡范围。全文保持原样，时间从片头起算。本地试排，关闭项目不会保存草稿。</p>
          <label className="block">
            必留文字
            <textarea
              rows={3}
              className={field + ' py-2'}
              value={doc.text}
              onChange={(e) => update({ text: e.target.value })}
            />
          </label>
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <label className="min-w-0">
              阅读语种
              <select
                className={field}
                value={doc.language}
                onChange={(e) => update({ language: e.target.value as ReadingLanguage })}
              >
                {Object.entries(readingProfiles)
                  .filter(([k]) => k !== 'custom')
                  .map(([k, v]) => (
                    <option value={k} key={k}>
                      {v.label}
                    </option>
                  ))}
              </select>
            </label>
            <label className="min-w-0">
              位置
              <select
                className={field}
                value={doc.bottom ? 'bottom' : 'top'}
                onChange={(e) => update({ bottom: e.target.value === 'bottom' })}
              >
                <option value="top">安全区上部</option>
                <option value="bottom">安全区下部</option>
              </select>
            </label>
            <label className="min-w-0">
              开始秒数
              <input
                className={field}
                type="number"
                step="0.01"
                min="0"
                value={Number.isFinite(doc.start) ? doc.start : ''}
                onChange={(e) => update({ start: e.target.valueAsNumber })}
              />
            </label>
            <label className="min-w-0">
              停留秒数
              <input
                className={field}
                type="number"
                step="0.01"
                min="0"
                value={Number.isFinite(doc.duration) ? doc.duration : ''}
                onChange={(e) => update({ duration: e.target.valueAsNumber })}
              />
            </label>
          </div>
          <label className="block">
            字号 {doc.size} px
            <input
              type="range"
              aria-label="声明字号"
              className="mt-2 w-full"
              min={24}
              max={64}
              value={doc.size}
              onChange={(e) => update({ size: e.target.valueAsNumber })}
            />
          </label>
          <p>
            估算按每秒 {readingProfiles[doc.language].limit} 个阅读单位，至少停留 2
            秒。文字内容和适用性需人工确认。
          </p>
        </div>
        <div className="min-w-0 space-y-2">
          {current ? (
            <>
              <canvas
                ref={image}
                aria-label="声明图层与同时间字幕范围"
                role="img"
                width={current.track.w}
                height={current.track.h}
                className="mx-auto block max-h-72 max-w-full rounded"
              />
              <details className="my-2 min-w-0">
                <summary className="cursor-pointer text-teal-200">原尺寸查看文字</summary>
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="原尺寸文字，可滚动"
                  className="mt-1 max-h-52 max-w-full overflow-auto rounded border border-white/15"
                >
                  <canvas ref={crop} role="img" aria-label="原尺寸声明图层" className="block max-w-none" />
                </div>
              </details>
              <p>金色为遮挡区，线框为同时段的字幕范围。仅导出声明图层。</p>
              <p>
                {current.layout.lines.length} 行 · 第 {current.layout.time.first} 至{' '}
                {current.layout.time.last} 帧 · 至少 {current.layout.need} 帧
              </p>
              {current.layout.hits.length > 0 ? (
                <p role="alert" className="text-red-200">
                  与 {current.layout.hits.length} 条字幕重叠，请换位置或时间。
                  <button
                    type="button"
                    className="ml-1 underline"
                    onClick={() => locate(current.layout.hits[0].id)}
                  >
                    定位首个冲突
                  </button>
                </p>
              ) : (
                <p>按当前轨道未发现相交。请复查字形和最终画面。</p>
              )}
            </>
          ) : (
            <p role="status" className="text-amber-200">
              {typeof result === 'string' && result
                ? result
                : track
                  ? '排版核对中…'
                  : '无法读取当前字幕布局。'}
            </p>
          )}
          {canExport && (
            <button
              type="button"
              className="rounded-lg bg-teal-300 px-3 py-2 font-medium text-teal-950 disabled:opacity-50"
              disabled={!current || current.layout.hits.length > 0}
              onClick={download}
            >
              下载透明图层与帧区间
            </button>
          )}
          {saved && <p role="status">{saved}</p>}
        </div>
      </div>
    </details>
  );
}
