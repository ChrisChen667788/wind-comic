'use client';
import { useState, useEffect, useRef } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { motions, codes, type BaseProof, type Intro } from '@/lib/intro-experiment';
const initial: Intro[] = [
  { title: '', motion: 'hold' },
  { title: '', motion: 'rise' },
  { title: '', motion: 'fade' },
];
const field =
  'rounded-lg border border-white/15 bg-[var(--cinema-surface-2)] p-2 text-sm text-[var(--cinema-text)]';
export function OpeningLab({ projectId }: { projectId: string }) {
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/opening-lab';
  const [open, setOpen] = useState(false),
    [variants, edit] = useState(initial),
    [source, pin] = useState<BaseProof>();
  const [message, say] = useState(''),
    [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const ready =
    variants.every((v) => v.title.trim().length && Array.from(v.title.trim()).length <= 28) &&
    new Set(variants.map((v) => v.title.trim().replace(/\s+/g, ' ') + ':' + v.motion)).size === 3;
  function change(i: number, patch: Partial<Intro>) {
    edit((v) => v.map((item, index) => (i === index ? { ...item, ...patch } : item)));
    say('');
  }
  async function send(render = false) {
    if (active.current) return;
    const ac = new AbortController();
    active.current = ac;
    setBusy(true);
    say('');
    if (!render) pin(undefined);
    try {
      const res = await fetch(url, {
        signal: ac.signal,
        cache: 'no-store',
        ...(render
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ stamp: source?.stamp, variants }),
            }
          : {}),
      });
      if (ac.signal.aborted) return;
      if (!res.ok) {
        const err = await res.json();
        if (ac.signal.aborted) return;
        if (res.status !== 400) pin(undefined);
        say(err.message || '操作失败，请重试。');
        return;
      }
      if (!render) {
        const proof = await res.json();
        if (!ac.signal.aborted) pin(proof);
        return;
      }
      const frames = Number(res.headers.get('X-Shared-Frames'));
      if (!Number.isInteger(frames) || frames < 1 || res.headers.get('content-type') !== 'application/zip')
        throw new Error();
      const blob = await res.blob();
      if (ac.signal.aborted) return;
      const address = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = address;
      a.download = 'openings-' + source?.digest.slice(0, 8) + '.zip';
      a.click();
      setTimeout(() => URL.revokeObjectURL(address), 30000);
      say('三条候选各有 ' + frames + ' 帧与原片逐帧一致。已请求下载对照包。');
    } catch {
      if (!ac.signal.aborted) say('结果未确认，请重试。');
    } finally {
      if (active.current === ac) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  function toggle(on: boolean) {
    setOpen(on);
    say('');
    pin(undefined);
    if (on) void send();
    else {
      active.current?.abort();
      active.current = null;
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="cinema-chip cursor-pointer hover:bg-white/10"
        onClick={() => toggle(true)}
      >
        开头实验
      </button>
      <Dialog open={open} onOpenChange={toggle}>
        <DialogContent className="flex max-h-[90dvh] max-w-lg flex-col gap-3 overflow-hidden text-[var(--cinema-text)]">
          <div className="shrink-0 pr-7">
            <DialogTitle>开头实验</DialogTitle>
          </div>
          <div className="min-h-0 min-w-0 space-y-2 overflow-y-auto px-1">
            <DialogHeader>
              <DialogDescription>每组加 2 秒无声片头，原片不变。每组最多 28 字。</DialogDescription>
            </DialogHeader>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs">
              <span>
                {source
                  ? '原片 ' + source.digest.slice(0, 12) + (source.tail ? ' · 已含片尾卡' : ' · 含原有结尾')
                  : '请先核对共用段'}
              </span>
              <button type="button" className={field} disabled={busy} onClick={() => send()}>
                重新核对
              </button>
            </div>
            <fieldset className="min-w-0 space-y-3" disabled={busy}>
              {variants.map((v, i) => (
                <div
                  key={codes[i]}
                  className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
                >
                  <b className="text-sm">{codes[i]}</b>
                  <input
                    className={field + ' min-w-0'}
                    placeholder="输入开头文案"
                    aria-label={codes[i] + ' 组文案'}
                    value={v.title}
                    onChange={(e) => change(i, { title: e.target.value })}
                  />
                  <select
                    aria-label={codes[i] + ' 组动作'}
                    className={field + ' col-start-2 sm:col-start-auto'}
                    value={v.motion}
                    onChange={(e) => change(i, { motion: e.target.value as Intro['motion'] })}
                  >
                    {Object.entries(motions).map(([k, name]) => (
                      <option key={k} value={k}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </fieldset>
            <div className="space-y-1 rounded-lg bg-white/5 p-3 text-xs leading-relaxed">
              {source && source.pending > 0 && (
                <p>内部审片仍有 {source.pending} 项素材授权待核。请勿对外发布。</p>
              )}
              <p>3 段片头 · 1 份原片 · 新增模型费用 0 元</p>
              <details>
                <summary className="cursor-pointer">格式限制与核对清单</summary>
                <p>本机渲染和存储未计价。对照包内含三份 MP4 和逐帧核对清单，仅供内部审片。</p>
                <p>原片需为本地 H.264 MP4，最高 1080p、60 秒、32 MiB。请选用尚未添加开头的成片。</p>
              </details>
            </div>
          </div>
          {message && (
            <p role="status" className="text-sm">
              {message}
            </p>
          )}
          <button
            type="button"
            className="shrink-0 rounded-lg bg-teal-300 px-3 py-2 text-sm font-medium text-teal-950 disabled:opacity-50"
            disabled={!ready || busy || !source}
            onClick={() => send(true)}
          >
            {busy ? (source ? '合成并逐帧核对中…' : '核对成片中…') : '生成三组并下载 ZIP'}
          </button>
        </DialogContent>
      </Dialog>
    </>
  );
}
