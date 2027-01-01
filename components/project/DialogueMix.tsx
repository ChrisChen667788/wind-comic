'use client';
import { useEffect, useRef, useState } from 'react';
import {
  envelope,
  gainAt,
  mixDefaults,
  mixKeys,
  mixBounds,
  type MixReport,
  type MixSettings,
} from '@/lib/project-mix';
import { AssetRightsDialog } from './asset-rights-dialog';

export function DialogueMix({ projectId }: { projectId: string }) {
  return <MixPanel key={projectId} projectId={projectId} />;
}
function MixPanel({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false),
    [rights, setRights] = useState(false);
  const [data, setData] = useState<MixReport>();
  const [ref, pick] = useState('');
  const [settings, tune] = useState<MixSettings>(mixDefaults);
  const [message, say] = useState(''),
    [busy, lock] = useState(false);
  const [clip, setClip] = useState<{ url: string; label: string; bed: boolean }>();
  const job = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      job.current?.abort();
    },
    [],
  );
  useEffect(
    () => () => {
      if (clip) URL.revokeObjectURL(clip.url);
    },
    [clip],
  );
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/dialogue-mix';
  async function act(action: string) {
    if (busy) return;
    const req = new AbortController();
    job.current = req;
    say('');
    lock(true);
    setClip(undefined);
    if (action === 'load') {
      setOpen(true);
      setData(undefined);
    }
    try {
      const res = await fetch(url, {
        signal: req.signal,
        ...(action === 'load'
          ? { method: 'GET' }
          : {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action, ref, settings, revision: data?.revision }),
            }),
      });
      if (!res.ok) {
        const error = await res.json().catch(() => ({}));
        throw Error(error.message || '操作失败，请重试。');
      }
      if (['listen', 'compare', 'bed'].includes(action)) {
        const blob = await res.blob();
        if (req.signal.aborted) return;
        if (blob.type !== 'audio/wav' || blob.size <= 44) throw Error('没有收到可试听的音频。');
        setClip({
          url: URL.createObjectURL(blob),
          label:
            action === 'listen'
              ? '对白与避让后音轨'
              : action === 'compare'
                ? '对白与原音轨'
                : '处理后的独立音轨',
          bed: action === 'bed',
        });
      } else {
        const next: MixReport = await res.json();
        setData(next);
        const selected =
          next.tracks.find((t) => t.ref === next.selected) ||
          next.tracks.find((t) => !t.issue) ||
          next.tracks[0];
        pick(selected?.ref || '');
        tune(next.saved || mixDefaults);
        if (action === 'save') say('已保存参数，原音轨未改变。');
        if (action === 'undo') say(next.saved ? '已恢复上次保存的包络。' : '已撤销保存，原音轨未改变。');
      }
    } catch (e) {
      if (!req.signal.aborted) say(e instanceof Error ? e.message : '混音不可用。');
    } finally {
      lock(false);
    }
  }
  const bed = data?.tracks.find((t) => t.ref === ref);
  const ready = !busy && data?.edit && bed && !bed.issue && !data.problems.length;
  const groups = envelope(data?.cues || [], settings);
  const duration = Math.max(1000, ...groups.map((g) => g.end + settings.releaseMs));
  const button = 'cinema-btn rounded-md border border-white/15 px-3 py-2 text-xs hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-teal-300 disabled:opacity-40';
  const changeTrack = (value: string) => {
    pick(value);
    tune(value === data?.selected && data.saved ? data.saved : mixDefaults);
    setClip(undefined);
    say('');
  };
  return (
    <section
      aria-label="对白避让混音"
      className="rounded-xl border border-white/10 p-4 text-sm text-white/85 space-y-3 min-w-0"
    >
      <div className="flex items-center flex-wrap gap-2">
        <h3 className="mr-auto font-medium">对白避让混音</h3>
        <button type="button" className={button} disabled={busy} onClick={() => act('load')}>
          {open ? '重新读取' : '设置对白避让'}
        </button>
        {open && (
          <button type="button" className={button} disabled={busy} onClick={() => setRights(true)}>
            素材授权
          </button>
        )}
      </div>
      {rights && (
        <AssetRightsDialog
          projectId={projectId}
          close={() => {
            setRights(false);
            act('load');
          }}
        />
      )}
      {open && data && (
        <>
          <p className="text-xs text-white/65">
            选择已授权的本地配乐或环境声。可撤销最近一次保存，成片和原音轨保持不变。
          </p>
          {!data.edit && <p>当前仅可查看。需编辑权限才能生成试听或更改参数。</p>}
          {data.stale && <p className="text-amber-200">之前的素材或授权已变化，旧包络未套用。</p>}
          {!data.tracks.length ? (
            <p>请先添加本地 WAV 或 MP3 配乐、环境声。</p>
          ) : (
            <label className="block">
              目标音轨
              <select
                value={ref}
                disabled={busy}
                onChange={(e) => changeTrack(e.target.value)}
                className="block bg-neutral-900 w-full rounded p-2 mt-1"
              >
                {data.tracks.map((t) => (
                  <option key={t.ref} value={t.ref}>
                    {t.name} · {(t.start / 1000).toFixed(3)} 秒{t.issue ? ' · ' + t.issue : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          {bed?.issue && <p className="text-amber-200">{bed.issue}</p>}
          {data.problems.length > 0 && (
            <p className="text-amber-200">
              {data.problems.slice(0, 4).join(' ')}
              {data.problems.length > 4 ? ' 等 ' + data.problems.length + ' 项' : ''}
            </p>
          )}
          {bed && (
            <>
              <div className="rounded-lg bg-black/30 px-3 py-2">
                <div className="text-xs">
                  {data.cues.length} 句对白 · 合并为 {groups.length} 段避让
                </div>
                <svg role="img" aria-label="对白时段与音轨音量曲线" viewBox="0 0 600 86" className="w-full">
                  {data.cues.map((c, i) => (
                    <rect
                      key={i}
                      x={(600 * c.start) / duration}
                      y="6"
                      height="66"
                      width={(600 * (c.end - c.start)) / duration}
                      fill="#83b4ff"
                      opacity=".17"
                    />
                  ))}
                  <polyline
                    fill="none"
                    stroke="#7be6c9"
                    strokeWidth="2"
                    points={Array.from(
                      { length: 601 },
                      (_, i) =>
                        i + ',' + (72 - 60 * gainAt((i * duration) / 600, bed.start, groups, settings)),
                    ).join(' ')}
                  />
                </svg>
                <div className="flex justify-between gap-2 text-xs text-white/65">
                  <span>0 s</span>
                  <span>蓝色为对白，绿线为音量</span>
                  <span>{(duration / 1000).toFixed(2)} s</span>
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-x-6 gap-y-3">
                {mixKeys.map((k) => {
                  const [name, min, max] = mixBounds[k];
                  return (
                    <label key={k} className="min-w-0 text-xs">
                      <span>{name}</span>
                      <output className="float-right tabular-nums">{settings[k]}</output>
                      <input
                        aria-label={name}
                        type="range"
                        disabled={!data.edit || busy}
                        value={settings[k]}
                        min={min}
                        max={max}
                        step={k === 'dropDb' ? 1 : 10}
                        className="w-full block mt-2 accent-teal-300"
                        onChange={(e) => {
                          tune({ ...settings, [k]: Number(e.target.value) });
                          setClip(undefined);
                          say('');
                        }}
                      />
                    </label>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['compare', '原声对照'],
                    ['listen', '试听混音'],
                    ['bed', '生成独立音轨'],
                    ['save', '保存包络'],
                  ] as const
                ).map(([action, label]) => (
                  <button
                    type="button"
                    key={action}
                    onClick={() => act(action)}
                    disabled={!ready}
                    className={button}
                  >
                    {label}
                  </button>
                ))}
                <button type="button" className={button} onClick={() => changeTrack(ref)} disabled={busy}>
                  还原调整
                </button>
              </div>
            </>
          )}
          {data.canUndo && (
            <button
              type="button"
              className={button}
              disabled={busy || !data.edit}
              onClick={() => act('undo')}
            >
              撤销上次保存
            </button>
          )}
        </>
      )}
      {busy && <p role="status">正在处理本机音轨…</p>}
      {message && <p role="status">{message}</p>}
      {clip && (
        <div className="space-y-2">
          <p>{clip.label}</p>
          <audio controls preload="metadata" className="w-full" src={clip.url} />
          {clip.bed && (
            <a className="underline" href={clip.url} download="dialogue-bed.wav">
              下载处理后的 WAV
            </a>
          )}
        </div>
      )}
    </section>
  );
}
