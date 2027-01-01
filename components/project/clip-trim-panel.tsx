'use client';
import { useEffect, useRef, useState } from 'react';
import { TransitionPanel, type JoinInput } from './transition-panel';
import { DeliveryCheck } from './delivery-check';
import { OfflineTemplate } from './offline-template';
import { ClipSpeedPanel } from './clip-speed-panel';
import type { SpeedPlan, SpeedSnapshot } from '@/lib/clip-speed';
import { describeClipColor } from '@/lib/clip-color';
import { rates } from '@/lib/edit-timebase';
import { rightsUses, useLabels, type RightsUse } from '@/lib/asset-rights';
import { trimSnap, validRange, type ClipRange, type TrimSource, type TrimPreview } from '@/lib/clip-trim';
const button = 'min-h-10 rounded-lg border border-white/20 px-3 hover:bg-white/10 disabled:text-white/40';
const input = 'min-w-0 min-h-10 w-full rounded-lg border border-white/20 bg-zinc-900 px-2 text-sm text-white';
export function ClipTrimPanel({
  projectId,
  shots,
}: {
  projectId: string;
  shots: { shotNumber: number; duration: number }[];
}) {
  const [purpose, setPurpose] = useState<RightsUse>('internal');
  const [sources, list] = useState<TrimSource[] | null>(null);
  const [selected, select] = useState('');
  const [preview, display] = useState<(TrimPreview & { speed: SpeedSnapshot }) | null>(null);
  const [range, setRange] = useState<ClipRange>({ start: 0, end: 0 });
  const [history, retain] = useState<ClipRange[]>([]);
  const [proxy, setProxy] = useState<{ url: string; cached: boolean; bytes: number } | null>(null);
  const player = useRef<HTMLVideoElement>(null);
  useEffect(
    () => () => {
      if (proxy) URL.revokeObjectURL(proxy.url);
    },
    [proxy],
  );
  const [error, fail] = useState('');
  const [notice, say] = useState('');
  const [busy, mark] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
    },
    [],
  );
  const item = sources?.find((s) => s.ref === selected);
  const ready = preview && preview.start === range.start && preview.end === range.end;
  const reset = (ref: string) => {
    setProxy(null);
    select(ref);
    display(null);
    retain([]);
    fail('');
    say('');
  };
  const update = (next: ClipRange) => {
    if (
      !preview ||
      !validRange(next, preview.frames) ||
      (next.start === range.start && next.end === range.end)
    )
      return;
    retain((h) => [...h.slice(-49), range]);
    setRange(next);
    fail('');
    say('');
  };
  async function act(
    action: 'list' | 'preview' | 'proxy' | 'export' | 'speed-save' | 'speed-export' | 'join',
    settings?: { speedRevision: string; plan?: SpeedPlan } | JoinInput,
  ): Promise<SpeedSnapshot | void> {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    mark(true);
    fail('');
    say('');
    try {
      const url = '/api/projects/' + encodeURIComponent(projectId) + '/clip-trim';
      const res = await fetch(url + '?purpose=' + purpose, {
        signal: controller.signal,
        cache: 'no-store',
        ...(action === 'list'
          ? {}
          : {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ref: item?.ref,
                revision: item?.revision,
                ...settings,
                action,
                purpose,
                ...(preview
                  ? { ...(action === 'proxy' || settings ? {} : { range }), stamp: preview.stamp }
                  : {}),
              }),
            }),
      });
      if (!res.ok) {
        setProxy(null);
        if ([401, 403, 409, 422].includes(res.status)) {
          list(null);
          reset('');
        }
        throw Error((await res.json()).message || '无法处理片段。');
      }
      if (action === 'speed-save') return (await res.json()) as SpeedSnapshot;
      if (action === 'list') {
        const { items }: { items: TrimSource[] } = await res.json();
        list(items);
        reset((items.find((r) => !r.issue) ?? items[0])?.ref ?? '');
      } else if (action === 'preview') {
        const result: TrimPreview & { speed: SpeedSnapshot } = await res.json();
        display(result);
        setRange({ start: result.start, end: result.end });
      } else {
        if (res.headers.get('content-type') !== 'video/mp4') throw Error('未收到可用的视频。');
        const blob = await res.blob();
        controller.signal.throwIfAborted();
        const url = URL.createObjectURL(blob);
        if (action === 'proxy') {
          setProxy({ url, cached: res.headers.get('X-Proxy-Cache') === 'hit', bytes: blob.size });
          return;
        }
        const a = document.createElement('a');
        a.href = url;
        a.download =
          action === 'join'
            ? 'shot-' + item?.shot + '-transition.mp4'
            : action === 'speed-export'
              ? 'shot-' + item?.shot + '-speed.mp4'
              : 'shot-' + item?.shot + '-' + range.start + '-' + (range.end - 1) + '.mp4';
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
        if (action === 'join') {
          say('两镜片段已导出，原片与成片保持不变。');
          return;
        }
        if (action === 'speed-export') {
          say('已导出变速副本，原片与成片未修改。');
          return;
        }
        say('已导出 ' + (range.end - range.start) + ' 帧 · ' + useLabels[purpose] + '。原片未修改。');
      }
    } catch (e) {
      if (!controller.signal.aborted) setProxy(null);
      if (!controller.signal.aborted) fail(e instanceof Error ? e.message : '操作失败，请重试。');
    } finally {
      pending.current = null;
      mark(false);
    }
  }
  const duration = shots.find((s) => s.shotNumber === item?.shot)?.duration;
  const [n, d] = preview ? preview.rate.split('/').map(Number) : [0, 1];
  const designed = duration ? Math.round((duration * n) / d) : 0;
  const edge = (start: boolean) => {
    if (!preview) return null;
    const name = start ? '首帧' : '末帧';
    const min = start ? 0 : range.start,
      max = start ? range.end - 1 : preview.frames - 1;
    const value = start ? range.start : range.end - 1;
    const move = (v: number) =>
      update(start ? { start: v, end: range.end } : { start: range.start, end: v + 1 });
    const targets = [0, preview.frames - 1, designed - 1].filter((p) => p >= min && p <= max);
    return (
      <div className="min-w-0 space-y-2">
        {ready ? (
          <img
            className="aspect-video w-full rounded-lg bg-black object-contain"
            src={start ? preview.first : preview.last}
            alt={name + '画面'}
          />
        ) : (
          <div className="grid aspect-video place-items-center rounded-lg bg-black/40 text-white/70">
            请更新预览
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-1">
          <button
            className={button}
            aria-label={name + '提前一帧'}
            disabled={value <= min}
            onClick={() => move(value - 1)}
          >
            −1
          </button>
          <span>
            {name} {value}
          </span>
          <button
            className={button}
            aria-label={name + '推后一帧'}
            disabled={value >= max}
            onClick={() => move(value + 1)}
          >
            +1
          </button>
        </div>
        <input
          aria-label={name + '位置'}
          className="w-full min-h-8 accent-cyan-200"
          type="range"
          min={min}
          max={max}
          value={value}
          step={1}
          onChange={(e) => move(trimSnap(Number(e.target.value), targets))}
        />
      </div>
    );
  };
  return (
    <section
      className="cinema-card min-w-0 break-words p-3 text-xs leading-relaxed text-white/85"
      aria-label="逐帧修剪"
    >
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-white">逐帧修剪</h3>
          <button className={button} onClick={() => act('list')}>
            {sources ? '刷新片段' : '选择本机片段'}
          </button>
        </div>
        <p className="text-white/70">
          选择用途，再读取本机已授权的镜头。仅导出新副本，不改变项目或原片。支持两分钟内、48 MiB
          以内的恒定帧率 MP4。
        </p>
        <select
          aria-label="修剪用途"
          value={purpose}
          className={input}
          onChange={(e) => {
            setPurpose(e.target.value as RightsUse);
            list(null);
            reset('');
          }}
        >
          {rightsUses.map((s) => (
            <option key={s} value={s}>
              {useLabels[s]}
            </option>
          ))}
        </select>
        {sources &&
          (!item ? (
            <p>当前项目没有可修剪的镜头视频。</p>
          ) : (
            <>
              <select
                aria-label="修剪镜头"
                value={selected}
                className={input}
                onChange={(e) => reset(e.target.value)}
              >
                {sources.map((s, i) => (
                  <option key={s.ref} value={s.ref}>
                    镜 {s.shot} · 片段 {i + 1}
                    {s.issue ? ' · ' + s.issue : ''}
                  </option>
                ))}
              </select>
              {item.issue ? (
                <p className="text-amber-200">{item.issue}。请核对本机文件与素材授权。</p>
              ) : (
                <button className={button} onClick={() => act('preview')}>
                  {preview ? '更新首尾预览' : '读取首尾画面'}
                </button>
              )}
            </>
          ))}
        {preview && (
          <>
            <p className="text-cyan-200">
              {rates[preview.rate]} fps · 原片 {preview.frames} 帧 · 保留 {range.end - range.start} 帧 ·{' '}
              {(((range.end - range.start) * d) / n).toFixed(3)} 秒 · {preview.sound ? '带原声' : '无音轨'}
            </p>
            <div className="space-y-1 rounded-lg border border-white/10 p-2">
              <p className="font-semibold text-white">原片色彩</p>
              <p>{describeClipColor(preview.color).details}</p>
              <p className="text-white/70">来自文件标记。项目出图设置不会改变这些读数。</p>
              {!describeClipColor(preview.color).complete && (
                <p className="text-amber-200">缺少完整标记，请向素材提供方确认来源。</p>
              )}
              {describeClipColor(preview.color).hdr && (
                <p className="text-amber-200">检测到 HDR。预览不能用于调色验收，建议先完成动态范围映射。</p>
              )}
            </div>
            <div className="space-y-2 rounded-lg bg-white/5 p-2">
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={button} onClick={() => act('proxy')}>
                  {proxy ? '重新核对代理片' : '低码率预览'}
                </button>
                {proxy && (
                  <button type="button" className={button} onClick={() => setProxy(null)}>
                    关闭代理片
                  </button>
                )}
              </div>
              <p className="text-white/70">代理片仅供查看完整镜头。修剪下载和重新合成都使用原片。</p>
              {proxy && (
                <>
                  <p role="status">
                    {proxy.cached ? '复用本机代理片' : '已生成代理片'} · {Math.ceil(proxy.bytes / 1024)} KiB ·{' '}
                    {preview.frames} 帧
                  </p>
                  <video
                    ref={player}
                    aria-label="完整镜头代理片"
                    className="block w-full max-h-60 rounded bg-black"
                    controls
                    playsInline
                    preload="metadata"
                    src={proxy.url}
                    onError={() => {
                      setProxy(null);
                      fail('浏览器无法播放代理片，请尝试其他浏览器。');
                    }}
                  />
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        ['跳到首帧', range.start],
                        ['跳到末帧', range.end - 1],
                      ] as const
                    ).map(([label, frame]) => (
                      <button
                        type="button"
                        key={label}
                        className={button}
                        onClick={() => {
                          const v = player.current;
                          if (v) {
                            v.pause();
                            v.currentTime = ((frame + 0.5) * d) / n;
                          }
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              {edge(true)}
              {edge(false)}
            </div>
            <p className="text-white/70">
              帧号从 0 开始，首帧和末帧都保留。拖动到片头、片尾或剧本时长附近 2 帧内会吸附。用 −1、+1
              可以逐帧微调。
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                className={button}
                disabled={!history.length}
                onClick={() => {
                  const prev = history.at(-1);
                  if (prev) {
                    setRange(prev);
                    retain(history.slice(0, -1));
                    say('');
                    fail('');
                  }
                }}
              >
                撤销修剪
              </button>
              <button className={button} onClick={() => update({ start: 0, end: preview.frames })}>
                恢复原长度
              </button>
              {designed > 0 && range.start + designed <= preview.frames && (
                <button className={button} onClick={() => update({ ...range, end: range.start + designed })}>
                  从首帧保留剧本时长
                </button>
              )}
              <button className={button + ' text-cyan-200'} disabled={!ready} onClick={() => act('export')}>
                下载修剪片段
              </button>
            </div>
            {item && sources && (
              <TransitionPanel
                key={'boundary-' + selected + preview.stamp}
                projectId={projectId}
                purpose={purpose}
                item={item}
                sources={sources}
                left={preview}
                range={range}
                ready={!!ready}
                submit={(settings) => void act('join', settings)}
              />
            )}
            {preview.speed && (
              <ClipSpeedPanel
                key={selected + preview.stamp}
                initial={preview.speed}
                info={preview}
                act={act}
              />
            )}
          </>
        )}
        <OfflineTemplate shots={shots} />
        <DeliveryCheck />
      </fieldset>
      {(busy || notice) && (
        <p role="status" className="mt-2">
          {busy ? '正在核对片段…' : notice}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-amber-200">
          {error}
        </p>
      )}
    </section>
  );
}
