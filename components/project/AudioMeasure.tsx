'use client';
import { useEffect, useRef, useState } from 'react';
import { audioVerdict, trackKinds, type AudioItem, type AudioMeasure } from '@/lib/audio-measure';
import { AssetRightsDialog } from './asset-rights-dialog';
type Result = { report?: AudioMeasure; message?: string };
const sec = (n: number) => (n / 1000).toFixed(3);
const reading = (n: number | null, unit: string) => (n == null ? '无读数' : n.toFixed(1) + ' ' + unit);
export function AudioMeasurePanel({ projectId }: { projectId: string }) {
  return <Report key={projectId} projectId={projectId} />;
}
function Report({ projectId }: { projectId: string }) {
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/audio-measure';
  const [edit, setEdit] = useState(false);
  const [tracks, setTracks] = useState<AudioItem[]>(),
    [rows, setRows] = useState<Record<string, Result>>({});
  const [busy, setBusy] = useState(''),
    [message, say] = useState(''),
    [rights, setRights] = useState(false);
  const [clip, listen] = useState<{ src: string; ref: string; offset: number }>();
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(
    () => () => {
      if (clip) URL.revokeObjectURL(clip.src);
    },
    [clip],
  );
  async function run(task: 'read' | 'measure' | 'listen', items: AudioItem[] = [], at?: number) {
    if (busy) return;
    const job = new AbortController();
    abort.current = job;
    setBusy(task);
    say('');
    listen(undefined);
    try {
      if (task === 'read') {
        setRows({});
        setTracks(undefined);
        const res = await fetch(url, { signal: job.signal });
        const body = await res.json();
        if (!res.ok) throw Error(body.message || '读取失败');
        setEdit(body.edit === true);
        setTracks(body.tracks);
        return;
      }
      for (const item of items) {
        if (job.signal.aborted) break;
        if (item.issue) continue;
        setBusy(item.ref);
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: job.signal,
          body: JSON.stringify({ ref: item.ref, revision: item.revision, at }),
        });
        if (task === 'listen' && res.ok) {
          const blob = await res.blob();
          if (!job.signal.aborted) listen({ src: URL.createObjectURL(blob), ref: item.ref, offset: at! });
          return;
        }
        const body = await res.json();
        if (res.status === 409 || res.status === 403 || res.status === 401) {
          setRows({});
          throw Error(body.message || '请重新读取。');
        }
        if (task === 'listen') throw Error(body.message || '无法试听。');
        setRows((prev) => ({ ...prev, [item.ref]: body }));
      }
    } catch (e) {
      say(
        job.signal.aborted
          ? '已停止，未测量的音轨可单独继续。'
          : e instanceof Error
            ? e.message
            : '请重新读取后再试。',
      );
    } finally {
      setBusy('');
    }
  }
  const btn =
    'rounded-md border border-white/15 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-teal-300 px-3 py-2 text-xs disabled:opacity-40';
  return (
    <section
      aria-label="响度与波形"
      className="space-y-3 min-w-0 rounded-xl border border-white/10 p-4 text-sm text-white/85"
    >
      <div className="flex flex-wrap gap-2 items-center">
        <h3 className="mr-auto font-medium">响度与波形</h3>
        <button className={btn} disabled={!!busy} onClick={() => run('read')}>
          {tracks ? '重新读取' : '读取音轨'}
        </button>
        {tracks && (
          <button className={btn} disabled={!!busy} onClick={() => setRights(true)}>
            素材授权
          </button>
        )}
      </div>
      {rights && (
        <AssetRightsDialog
          projectId={projectId}
          close={() => {
            setRights(false);
            run('read');
          }}
        />
      )}
      {tracks && (
        <>
          <p className="text-xs text-white/65">
            按原始采样率测量。标出连续 3 个同向满幅样本和持续至少 0.4
            秒的低电平区间。静音可能是创作留白，请试听确认。
          </p>
          {!edit && <p>当前仅可查看音轨清单，测量和试听需要编辑权限。</p>}
          {tracks.length === 0 ? (
            <p>项目暂无音轨或成片。</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  className={btn}
                  disabled={!edit || !!busy || tracks.every((t) => !!t.issue)}
                  onClick={() => run('measure', tracks)}
                >
                  逐轨测量
                </button>
                <span className="text-xs">
                  已读 {Object.keys(rows).length} / {tracks.length}
                </span>
                {!!busy && (
                  <button className={btn} onClick={() => abort.current?.abort()}>
                    停止
                  </button>
                )}
              </div>
              <ul className="space-y-3">
                {tracks.map((t) => {
                  const row = rows[t.ref],
                    r = row?.report;
                  return (
                    <li key={t.ref} className="rounded-lg bg-black/20 p-3 space-y-2 min-w-0 break-words">
                      <div className="flex gap-2 items-center flex-wrap">
                        <span className="mr-auto">
                          {trackKinds[t.kind]}
                          {t.shot != null ? ' · 镜 ' + t.shot : ''} · {t.name}
                        </span>
                        {!t.issue && (
                          <button
                            className={btn}
                            disabled={!edit || !!busy}
                            onClick={() => run('measure', [t])}
                          >
                            {busy === t.ref ? '处理中…' : r ? '重测' : '测量'}
                          </button>
                        )}
                      </div>
                      {(t.issue || row?.message) && (
                        <p className="text-amber-200">{t.issue || row?.message}</p>
                      )}
                      {r && (
                        <>
                          <div className="flex flex-wrap gap-2 text-xs">
                            <strong>{audioVerdict(r)}</strong>
                            <span>
                              {sec(r.durationMs)} s · {r.rate} Hz · {r.channels} 声道
                            </span>
                          </div>
                          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                            {(
                              [
                                ['综合响度', reading(r.integrated, 'LUFS')],
                                ['真峰值', reading(r.truePeak, 'dBTP')],
                                ['采样峰值', reading(r.samplePeak, 'dBFS')],
                              ] as const
                            ).map(([name, value]) => (
                              <div className="flex flex-wrap sm:flex-col gap-1 justify-between" key={name}>
                                <dt className="text-white/60">{name}</dt>
                                <dd className="tabular-nums">{value}</dd>
                              </div>
                            ))}
                          </dl>
                          <svg className="w-full" role="img" aria-label="异常位置" viewBox="0 0 600 20">
                            <rect width="600" height="20" rx="6" fill="#3e495c" />
                            {r.faults.map((f, i) => (
                              <rect
                                key={i}
                                x={(600 * f.fromMs) / r.durationMs}
                                y="0"
                                width={Math.max(2, (600 * (f.untilMs - f.fromMs)) / r.durationMs)}
                                height="20"
                                fill={f.kind === 'quiet' ? '#8fbafa' : '#ffb176'}
                              />
                            ))}
                          </svg>
                          <div className="space-y-1 max-h-56 overflow-y-auto">
                            {r.faults.map((f, i) => (
                              <button
                                key={i}
                                disabled={!!busy}
                                className="text-left block w-full text-xs py-1 hover:underline"
                                onClick={() => run('listen', [t], f.fromMs)}
                              >
                                <span className={f.kind === 'quiet' ? 'text-blue-200' : 'text-orange-200'}>
                                  {f.kind === 'quiet' ? '低电平' : '疑似削波 · 声道 ' + f.channel}
                                </span>{' '}
                                · {sec(f.fromMs)}–{sec(f.untilMs)} s
                                {t.shot != null && t.startMs != null
                                  ? ' · 剧本 ' + sec(t.startMs + f.fromMs) + ' s'
                                  : ''}{' '}
                                · 试听
                              </button>
                            ))}
                            {r.more > 0 && <p className="text-xs">另有 {r.more} 处未展开。</p>}
                          </div>
                          {clip?.ref === t.ref && (
                            <>
                              <span className="text-xs">
                                从 {sec(Math.max(0, clip.offset - 500))} s 开始试听
                              </span>
                              <audio className="w-full" controls src={clip.src} />
                            </>
                          )}
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
