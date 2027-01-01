'use client';
import { planClipColor, describeClipColor } from '@/lib/clip-color';
import { useEffect, useRef, useState } from 'react';
import {
  boundaryChoices,
  boundaryPlan,
  type BoundaryChoice,
  type BoundaryRequest,
} from '@/lib/transition-boundary';
import type { ClipRange, TrimPreview, TrimSource } from '@/lib/clip-trim';
import { frameTime } from '@/lib/clip-speed';

export type JoinInput = { right: { ref: string; revision: string; stamp: string }; join: BoundaryRequest };
const button = 'min-h-10 rounded-lg border border-white/20 px-3 hover:bg-white/10 disabled:text-white/40';
const input = 'min-h-10 w-full min-w-0 rounded-lg border border-white/20 bg-zinc-900 px-2 text-sm text-white';
export function TransitionPanel({
  projectId,
  purpose,
  item,
  sources,
  left,
  range,
  ready,
  submit,
}: {
  projectId: string;
  purpose: string;
  item: TrimSource;
  sources: TrimSource[];
  left: TrimPreview;
  range: ClipRange;
  ready: boolean;
  submit: (params: JoinInput) => void;
}) {
  const allowed = sources.filter((s) => s.shot !== item.shot && !s.issue);
  const [ref, setRef] = useState((allowed.find((s) => s.shot > item.shot) ?? allowed[0])?.ref ?? '');
  const [right, show] = useState<TrimPreview | null>(null);
  const [limit, changeLimit] = useState(0);
  const [frames, setFrames] = useState(6);
  const [choice, choose] = useState<BoundaryChoice>('shorten');
  const [mapFull, confirmRange] = useState(false);
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const next = allowed.find((s) => s.ref === ref);
  if (!next) return null;
  const { revision, shot } = next;
  const join = { left: range, right: { start: 0, end: limit }, choice, frames, mapFull };
  const plan = right ? boundaryPlan(join, left.frames, right.frames, left.rate) : null;
  const colors = right ? planClipColor(left.color, right.color) : null;
  const blocked =
    !colors?.allowed ||
    (colors.convert && !mapFull) ||
    !ready ||
    !plan ||
    (choice === 'shorten' && !plan.overlap);
  async function read() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    show(null);
    confirmRange(false);
    fail('');
    setBusy(true);
    try {
      const res = await fetch('/api/projects/' + encodeURIComponent(projectId) + '/clip-trim', {
        method: 'POST',
        signal: controller.signal,
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose, revision, ref, action: 'preview' }),
      });
      const result = await res.json();
      if (!res.ok) throw Error(result.message || '无法读取后一镜。');
      if (result.rate !== left.rate) throw Error('请先将两个镜头转为相同帧率。');
      show(result);
      changeLimit(result.frames);
    } catch (e) {
      if (!controller.signal.aborted) fail(e instanceof Error ? e.message : '无法核对后一镜。');
    } finally {
      setBusy(false);
      pending.current = null;
    }
  }
  return (
    <details className="min-w-0 space-y-3 rounded-lg border border-white/15 p-3">
      <summary className="cursor-pointer font-semibold text-white">转场检查 · 两镜拼接</summary>
      <p>
        前镜使用上面保留的范围，后一镜从第 0
        帧开始。两镜需同帧率、同尺寸。下载独立片段，有原声时一并处理。已有成片保持不变。
      </p>
      <label className="block">
        后一镜
        <select
          value={ref}
          className={input}
          disabled={busy}
          onChange={(e) => {
            setRef(e.target.value);
            show(null);
            fail('');
          }}
        >
          {allowed.map((s) => (
            <option value={s.ref} key={s.ref}>
              镜 {s.shot} · 素材 {s.slot}
            </option>
          ))}
        </select>
      </label>
      <button type="button" disabled={busy} onClick={read} className={button}>
        {busy ? '正在读取…' : '核对后一镜'}
      </button>
      {error && (
        <p className="text-amber-200" role="alert">
          {error}
        </p>
      )}
      {right && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div>
              {ready ? (
                <img className="aspect-video rounded bg-black" alt="前镜结束" src={left.last} />
              ) : (
                <div className="aspect-video">请更新首尾预览</div>
              )}
              镜 {item.shot} · 保留 {range.end - range.start} 帧
            </div>
            <div>
              <img className="aspect-video rounded bg-black" alt="后镜开头" src={right.first} />镜 {shot} · 共{' '}
              {right.frames} 帧
            </div>
          </div>
          {colors && (
            <div className="space-y-1 rounded border border-white/15 p-2">
              <p className="font-medium">拼接色彩核对</p>
              <p>前镜 · {describeClipColor(left.color).details}</p>
              <p>后镜 · {describeClipColor(right.color).details}</p>
              <p
                className={colors.allowed && colors.known ? 'text-cyan-200' : 'text-amber-200'}
                role="status"
              >
                {colors.reason}
              </p>
              {colors.convert && (
                <label className="flex min-h-10 items-center gap-2">
                  <input type="checkbox" checked={mapFull} onChange={(e) => confirmRange(e.target.checked)} />
                  确认转换全范围片段
                </label>
              )}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <label className="min-w-0">
              后一镜保留帧数
              <input
                type="number"
                min={1}
                max={right.frames}
                value={Number.isFinite(limit) ? limit : ''}
                onChange={(e) => changeLimit(e.target.valueAsNumber)}
                className={input}
              />
            </label>
            <label className="min-w-0">
              目标叠化帧数
              <input
                type="number"
                min={1}
                max={60}
                value={Number.isFinite(frames) ? frames : ''}
                onChange={(e) => setFrames(e.target.valueAsNumber)}
                className={input}
              />
            </label>
          </div>
          <label className="block">
            边界处理
            <select
              value={choice}
              className={input}
              onChange={(e) => choose(e.target.value as BoundaryChoice)}
            >
              {Object.entries(boundaryChoices).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          {plan ? (
            <>
              <p className={plan.short ? 'text-amber-200' : 'text-white/70'}>
                两侧各留一帧，前镜余 {plan.first - 1} 帧，后镜余 {plan.second - 1} 帧。
                {plan.short ? '叠化余量不足。' : ''}
              </p>
              {choice === 'shorten' && !plan.overlap ? (
                <p role="alert">无法再缩短，请补帧或改为硬切。</p>
              ) : (
                <>
                  <div className="flex h-3 overflow-hidden rounded" aria-hidden="true">
                    <div className="bg-cyan-200" style={{ width: (plan.offset / plan.output) * 100 + '%' }} />
                    <div
                      className="bg-amber-200"
                      style={{ width: (plan.overlap / plan.output) * 100 + '%' }}
                    />
                    <div className="flex-1 bg-indigo-300" />
                  </div>
                  <p className="text-cyan-200" role="status">
                    {plan.overlap ? '叠化 ' + plan.overlap + ' 帧' : '硬切'} · 共 {plan.output} 帧 ·{' '}
                    {frameTime(plan.output, left.rate).toFixed(3)} 秒
                  </p>
                  {(plan.before > 0 || plan.after > 0) && (
                    <p>
                      前镜末尾延长 {plan.before} 帧，后一镜开头延长 {plan.after}{' '}
                      帧。使用静帧，新增时长不复制声音。
                    </p>
                  )}
                </>
              )}
            </>
          ) : (
            <p role="alert">请核对范围，叠化 1 至 60 帧，总长最多 120 秒。</p>
          )}
          <button
            type="button"
            className={button}
            disabled={blocked}
            onClick={() => submit({ right: { ref, revision, stamp: right.stamp }, join })}
          >
            下载两镜片段
          </button>
        </>
      )}
    </details>
  );
}
