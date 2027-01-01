'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { NoticeLayoutPanel } from './notice-layout-panel';
import { FRAME_RATES } from '@/lib/project-format';
import {
  inspectCaptions,
  defaultMask,
  screens,
  type Aspect,
  type Layout,
  type Preview,
  type Row,
} from '@/lib/subtitle-mask';
import type { SpeedCue } from '@/lib/subtitle-speed';
import type { CaptionPlatform, CaptionPreset } from '@/lib/caption-style';

function font(style: CaptionPreset, size: number) {
  return (style === 'clean' ? '400 ' : '700 ') + size + 'px sans-serif';
}

function Frame({ row, layout, preview }: { row: Row; layout: Layout; preview: Preview }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const { w, h, outline, fontSize } = layout;
    const { mask, style } = preview;
    ctx.fillStyle = '#202938';
    ctx.fillRect(0, 0, w, h);
    const top = (mask.top * h) / 100,
      bottom = (mask.bottom * h) / 100,
      right = (mask.right * w) / 100;
    ctx.font = font(style, fontSize);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2 * outline;
    ctx.strokeStyle = '#05060b';
    ctx.fillStyle = 'white';
    for (const { line, box } of row.lines) {
      const y = (box.top + box.bottom) / 2;
      ctx.strokeText(line, w / 2, y);
      ctx.fillText(line, w / 2, y);
    }
    ctx.fillStyle = 'rgba(251,191,36,0.34)';
    ctx.fillRect(0, 0, w, top);
    ctx.fillRect(w - right, top, right, h - bottom - top);
    ctx.fillRect(0, h - bottom, w, bottom);
    ctx.lineWidth = Math.max(2, h / 320);
    for (const { box, hits } of row.lines) {
      ctx.strokeStyle = hits.length ? '#ff9386' : '#58dec4';
      ctx.strokeRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
    }
  }, [layout, row, preview]);
  return (
    <canvas
      ref={canvas}
      aria-label={'模拟字幕画面，第 ' + row.segment + ' 段第 ' + row.part + ' 条'}
      role="img"
      className="mx-auto block h-auto max-h-96 max-w-full rounded border border-white/15"
      width={layout.w}
      height={layout.h}
    />
  );
}
const masks = [
  ['top', '标题高度'],
  ['right', '侧栏宽度'],
  ['bottom', '底部高度'],
] as const;
const input = 'mt-1 block min-h-10 w-full rounded-lg border border-white/15 bg-zinc-900 px-2';
export function SubtitleMaskPanel({
  cues,
  total,
  canExport = false,
  aspect,
  fps,
  onLocate,
}: {
  cues: readonly SpeedCue[];
  total?: number;
  canExport?: boolean;
  aspect?: string;
  fps?: number;
  onLocate: (id: string) => void;
}) {
  const [open, expand] = useState(false);
  const [preview, update] = useState<Preview>(() => ({
    aspect: aspect && Object.hasOwn(screens, aspect) ? (aspect as Aspect) : '16:9',
    fps: FRAME_RATES.some((v) => v === fps) ? Number(fps) : 24,
    style: 'clean',
    platform: 'douyin',
    mask: defaultMask('douyin'),
  }));
  const [selection, select] = useState('');
  const [showAll, show] = useState(false);
  const result = useMemo(() => {
    if (!open) return null;
    try {
      const ctx = document.createElement('canvas').getContext('2d');
      if (!ctx) return null;
      ctx.font = font(preview.style, 100);
      const cache = new Map<string, number>();
      return inspectCaptions(cues, preview, (text) => {
        let width = cache.get(text);
        if (width === undefined) {
          width = ctx.measureText(text).width / 100;
          cache.set(text, width);
        }
        return width;
      });
    } catch {
      return null;
    }
  }, [open, cues, preview]);
  if (!cues.length && !total) return null;
  const issues = result?.rows.filter((r) => r.flagged) ?? [];
  const rows = showAll ? (result?.rows ?? []) : issues;
  const selected = rows.find((r) => r.key === selection) ?? rows[0] ?? result?.rows[0];
  const position = (r: Row) => '第 ' + r.segment + ' 段第 ' + r.part + ' 条';
  const label = (r: Row) =>
    r.frames
      ? '帧 ' +
        r.frames.first +
        '–' +
        r.frames.last +
        ' · ' +
        (r.frames.first / preview.fps).toFixed(3) +
        ' 秒起'
      : '时长内没有可显示帧';
  return (
    <details
      className="mt-3 min-w-0 rounded-xl border border-white/10 bg-white/[.025] p-3 text-xs text-white/80"
      onToggle={(e) => {
        if (e.target === e.currentTarget) expand(e.currentTarget.open);
      }}
    >
      <summary className="cursor-pointer font-medium text-white">
        字幕遮挡预览{total ? '与免责声明' : ''}
      </summary>
      {open && (
        <>
          <p className="my-2 leading-5 text-white/65">
            按字幕轨道模拟标题、侧栏和底部控件。黄区表示遮挡范围，红框标出相交行。帧从 0
            起算。调整预览不会更改成片。
          </p>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            <label>
              模拟画幅
              <select
                className={input}
                value={preview.aspect}
                onChange={(e) => update({ ...preview, aspect: e.target.value as Aspect })}
              >
                {Object.keys(screens).map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </label>
            <label>
              播放界面
              <select
                className={input}
                value={preview.platform}
                onChange={(e) => {
                  const platform = e.target.value as CaptionPlatform;
                  update({ ...preview, platform, mask: defaultMask(platform) });
                }}
              >
                <option value="douyin">抖音参考</option>
                <option value="xiaohongshu">小红书参考</option>
                <option value="none">常规播放器</option>
              </select>
            </label>
            <label>
              预览帧率
              <select
                className={input}
                value={preview.fps}
                onChange={(e) => update({ ...preview, fps: Number(e.target.value) })}
              >
                {FRAME_RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate} fps
                  </option>
                ))}
              </select>
            </label>
            <label>
              字幕样式
              <select
                className={input}
                value={preview.style}
                onChange={(e) => update({ ...preview, style: e.target.value as CaptionPreset })}
              >
                <option value="clean">简洁</option>
                <option value="social">社媒</option>
                <option value="bold">粗体</option>
                <option value="karaoke">扫光</option>
              </select>
            </label>
          </div>
          <div className="my-3 flex flex-wrap items-center gap-3">
            {masks.map(([key, name]) => (
              <label key={key} className="min-w-28 flex-1">
                {name} {preview.mask[key]}%
                <input
                  type="range"
                  min="0"
                  max="45"
                  className="block h-8 w-full accent-amber-300"
                  value={preview.mask[key]}
                  onChange={(e) =>
                    update({ ...preview, mask: { ...preview.mask, [key]: Number(e.target.value) } })
                  }
                />
              </label>
            ))}
            <button
              type="button"
              className="min-h-9 px-1 text-cyan-200"
              onClick={() => update({ ...preview, mask: defaultMask(preview.platform) })}
            >
              恢复遮挡范围
            </button>
          </div>
        </>
      )}
      {total !== undefined && total > 0 && (
        <NoticeLayoutPanel
          preview={preview}
          track={result}
          total={total}
          canExport={canExport}
          locate={onLocate}
        />
      )}
      {open && (
        <>
          {!result ? (
            <p role="alert">无法测量字幕，请检查浏览器画布支持和字幕内容。</p>
          ) : (
            <>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
                <p role="status">
                  共 {result.rows.length} 条 · 需检查 {issues.length} 条 · 无效时间 {result.invalid} 段
                </p>
                <button
                  type="button"
                  className="min-h-9 px-1 text-cyan-200"
                  aria-pressed={showAll}
                  onClick={() => show(!showAll)}
                >
                  {showAll ? '仅看风险' : '查看所有字幕'}
                </button>
              </div>
              {selected ? (
                <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                  <div className="min-w-0 text-center">
                    <Frame row={selected} layout={result} preview={preview} />
                    <p className="mt-2 leading-5">
                      {position(selected)} · {label(selected)}
                    </p>
                    <button
                      type="button"
                      className="mt-1 min-h-10 rounded-lg border border-white/20 px-3"
                      onClick={() => onLocate(selected.id)}
                    >
                      定位到字幕轨道
                    </button>
                  </div>
                  <ol aria-label="字幕遮挡结果" className="max-h-96 min-w-0 space-y-2 overflow-auto">
                    {rows.map((r) => (
                      <li key={r.key}>
                        <button
                          type="button"
                          className="w-full rounded-lg border border-white/10 p-2 text-left leading-5 aria-pressed:border-cyan-300"
                          aria-pressed={selected.key === r.key}
                          onClick={() => select(r.key)}
                        >
                          <span className="block text-white">
                            {position(r)} · {label(r)}
                          </span>
                          {r.lines.map(({ line, hits }, i) => (
                            <span key={i} className="block [overflow-wrap:anywhere]">
                              <span className={hits.length ? 'text-amber-200' : 'text-teal-200'}>
                                第 {i + 1} 行 · {hits.join('、') || '未相交'}
                              </span>
                              <span className="ml-2 text-white/85">{line}</span>
                            </span>
                          ))}
                        </button>
                      </li>
                    ))}
                    {!rows.length && <li>未发现和当前遮挡区域相交的字幕。可查看所有字幕逐条确认。</li>}
                  </ol>
                </div>
              ) : (
                <p>没有可预览的有效字幕段。</p>
              )}
            </>
          )}
          <p className="mt-2 leading-5 text-white/60">
            平台比例为估计值。预览使用本机字体和当前轨道时间，未计入成片的转场、变速和语速修正。交付前请用实际播放器复查。
          </p>
        </>
      )}
    </details>
  );
}
