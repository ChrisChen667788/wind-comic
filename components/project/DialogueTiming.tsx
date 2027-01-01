'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { getToken } from '@/lib/auth';
import {
  type DeliveryMark,
  lineCaption,
  markNames,
  maxFrames,
  monoWav,
  RATE,
  readMono,
  renderDelivery,
} from '@/lib/dialogue-timing';

type Source = { pcm: Int16Array; text: string; revision: string; edit: boolean };
type Props = { projectId: string; shotNumber: number; onSaved: () => void };
const seconds = (ms: number) => (ms / 1000).toFixed(3) + ' 秒';
const btn = 'rounded border border-white/20 px-2 py-1 hover:bg-white/10 disabled:opacity-40';
function headers() {
  const token = getToken();
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) };
}

function useFile(blob: Blob | null) {
  const [entry, setEntry] = useState<{ blob: Blob; url: string } | null>(null);
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setEntry({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return entry && entry.blob === blob ? entry.url : undefined;
}

export function DialogueTiming({ projectId, shotNumber, onSaved }: Props) {
  const endpoint = '/api/projects/' + encodeURIComponent(projectId) + '/dialogue-timing';
  const [source, setSource] = useState<Source | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [marks, setMarks] = useState<DeliveryMark[]>([]);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState('250');
  const [kind, setKind] = useState<DeliveryMark['kind']>('pause');
  const player = useRef<HTMLAudioElement>(null);
  const [saved, setSaved] = useState('');
  const mix = useMemo(() => (source ? renderDelivery(source.pcm, marks) : null), [source, marks]);
  const audio = useFile(
    useMemo(() => (mix ? new Blob([monoWav(mix.pcm)], { type: 'audio/wav' }) : null), [mix]),
  );
  const caption = useFile(
    useMemo(
      () =>
        source && mix
          ? new Blob([lineCaption(source.text, mix.durationMs)], { type: 'text/plain;charset=utf-8' })
          : null,
      [mix, source],
    ),
  );
  const max = source ? Math.ceil((source.pcm.length * 1000) / RATE) - 1 : 0;
  const name = 'shot-' + shotNumber;
  const fingerprint = JSON.stringify(marks);
  async function load() {
    setBusy(true);
    setNotice('');
    try {
      const r = await fetch(endpoint + '?shot=' + shotNumber, { headers: headers(), cache: 'no-store' });
      const body = await r.json();
      if (!r.ok) {
        setNotice(body.message);
        return;
      }
      const pcm = readMono(Uint8Array.from(atob(body.pcm), (c) => c.charCodeAt(0)));
      setSource({ pcm, text: body.text, revision: body.revision, edit: body.edit });
      setAt(Math.round((Math.ceil((pcm.length * 1000) / RATE) - 1) / 2));
    } catch {
      setNotice('原声读取失败，请重试。');
    } finally {
      setBusy(false);
    }
  }
  function change(next: DeliveryMark[]) {
    if (!source) return;
    try {
      const updated = renderDelivery(source.pcm, next);
      setMarks(updated.marks);
      setNotice('');
    } catch (e) {
      setNotice((e as Error).message);
    }
  }
  function pickTime() {
    let time = Math.round((player.current?.currentTime || 0) * 1000);
    for (const m of marks) {
      if (m.kind !== 'emphasis' && time >= m.atMs) time = Math.max(m.atMs, time - m.lengthMs);
    }
    setAt(Math.min(max, time));
  }
  async function save() {
    if (!source || !mix) return;
    setNotice('');
    setBusy(true);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ shotNumber, revision: source.revision, marks }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice(data.message);
        return;
      }
      setSaved(fingerprint);
      setNotice('已另存气口版。可在下方试听和采用，原声仍保留。');
      onSaved();
    } catch {
      setNotice('未确认保存结果，请刷新版本列表后核对。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      aria-label={'镜 ' + shotNumber + ' 对白气口'}
      className="rounded-md bg-black/20 p-2 space-y-2 text-[11px] text-white/75"
    >
      <p>本地气口 · 停顿插入留白，重音提高响度，犹豫在留白后缓慢渐入。在线重录不接收这些标记。</p>
      {!source && (
        <button type="button" className={btn} onClick={load} disabled={busy}>
          {busy ? '正在读取…' : '读取本镜原声'}
        </button>
      )}
      {source && mix && (
        <>
          <p className="break-words text-white/90">{source.text}</p>
          <audio
            ref={player}
            className="w-full min-w-0 h-9"
            controls
            src={audio}
            preload="metadata"
            aria-label="气口预听"
          />
          <p aria-live="polite">
            原声 {seconds((source.pcm.length * 1000) / RATE)} · 试听与单句字幕 {seconds(mix.durationMs)}
          </p>
          {mix.pcm.length > maxFrames && (
            <p role="status" className="rounded-md border border-amber-200/30 bg-amber-100/5 p-2 text-amber-100">
              这版超过 60 秒，仍可下载或另存。采用后如需再调气口，请先切回「气口前原声」或上一版较短的录音。
            </p>
          )}
          <fieldset className="min-w-0 space-y-2" disabled={busy}>
            <div className="flex flex-wrap items-center gap-2">
              <label>
                原声位置 {seconds(at)}
                <input
                  className="block w-full accent-[#E8C547]"
                  type="range"
                  aria-label="原声位置"
                  min={0}
                  max={max}
                  step={1}
                  value={at}
                  onChange={(e) => setAt(Number(e.target.value))}
                />
              </label>
              <button type="button" onClick={pickTime} className={btn}>
                取播放点
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                aria-label="标记类型"
                className="p-1 rounded bg-[#20202a]"
                value={kind}
                onChange={(e) => setKind(e.target.value as DeliveryMark['kind'])}
              >
                {Object.entries(markNames).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              <label>
                时长{' '}
                <input
                  type="number"
                  aria-label="标记时长"
                  min={40}
                  max={2000}
                  className="w-14 bg-white/10 rounded p-1"
                  value={length}
                  onChange={(e) => setLength(e.target.value)}
                />{' '}
                毫秒
              </label>
              <button
                className={btn}
                type="button"
                onClick={() => change([...marks, { atMs: at, lengthMs: Number(length), kind }])}
              >
                添加标记
              </button>
            </div>
            {marks.map((m, i) => (
              <div key={m.atMs} className="flex flex-wrap gap-2 items-center">
                <button
                  type="button"
                  className="text-[#E8C547]"
                  onClick={() => {
                    setAt(m.atMs);
                    setLength(String(m.lengthMs));
                    setKind(m.kind);
                  }}
                >
                  {seconds(m.atMs)} · {markNames[m.kind]} {m.lengthMs} 毫秒
                </button>
                <button type="button" className={btn} onClick={() => change(marks.filter((_, j) => i !== j))}>
                  删除{markNames[m.kind]}
                </button>
              </div>
            ))}
          </fieldset>
          <div className="flex flex-wrap items-center gap-2">
            <a className={btn} href={audio} download={name + '.wav'}>
              下载 WAV
            </a>
            <a className={btn} href={caption} download={name + '.srt'}>
              单句 SRT
            </a>
            {source.edit ? (
              <button
                className={btn + ' text-[#E8C547]'}
                type="button"
                disabled={busy || !marks.length || saved === fingerprint}
                onClick={save}
              >
                {busy ? '保存中…' : '另存气口版'}
              </button>
            ) : (
              <span>只读预听</span>
            )}
          </div>
          <p className="text-white/55">
            字幕从本句零点开始，跟随预听长度。不会移动影片中的镜头和整片字幕。另存使用项目的存储设置。
          </p>
        </>
      )}
      {notice && (
        <p role="status" className="text-[#E8C547]">
          {notice}
        </p>
      )}
    </section>
  );
}
