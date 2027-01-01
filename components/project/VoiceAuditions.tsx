'use client';
import { useEffect, useState } from 'react';
import { VOICE_CATALOG } from '@/lib/character-studio';
import { EMOTION_LABELS } from '@/lib/tts-prosody';
import type { auditionBoard } from '@/lib/voice-audition';
import { getToken } from '@/lib/auth';
type Board = Awaited<ReturnType<typeof auditionBoard>>;
type Entry = Board['current'][number];
const label = (id: string) => VOICE_CATALOG.find((v) => v.id === id)?.label || '未知音色';
const btn = 'min-h-9 rounded border border-white/15 px-2 disabled:opacity-40';
function headers() {
  const token = getToken();
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) };
}

function Sample({ entry }: { entry: Entry }) {
  return (
    <div className="space-y-1 min-w-0 rounded-md bg-black/20 p-2">
      <p className="break-words">
        {label(entry.voice)} · {entry.language} · {entry.emotion} ·{' '}
        {entry.provider === 'mock-tts' ? '演示音' : entry.provider} ·{' '}
        {new Date(entry.recordedAt).toLocaleString()}
      </p>
      {entry.reason && <p className="text-amber-200">{entry.reason}，只能作为旧版参考</p>}
      {entry.audioUrl ? (
        <>
          <audio
            aria-label={'重听' + label(entry.voice)}
            controls
            preload="none"
            className="h-8 w-full"
            src={entry.audioUrl}
          />
          <p className="text-white/60">
            重听不再合成 · 本次估算 ¥{entry.estimatedCny?.toFixed(2) ?? '待核对'}
            {entry.provider !== 'mock-tts' && !entry.costLogged ? ' · 用量未记入，请核对账单' : ''}
          </p>
        </>
      ) : (
        <p>{entry.state === 'pending' ? '等待返回，请稍后刷新' : '未取得可用录音，请先核对用量。'}</p>
      )}
    </div>
  );
}

export function VoiceAuditions({
  projectId,
  shots,
  initialVoice,
}: {
  projectId: string;
  shots: number[];
  initialVoice: string;
}) {
  const [shot, setShot] = useState(shots[0]);
  const [emotion, setEmotion] = useState('中性');
  const [voice, setVoice] = useState(initialVoice);
  const [refresh, setRefresh] = useState(0);
  const [board, setBoard] = useState<Board | null>(null);
  const [message, setMessage] = useState('');
  const [authorized, setAuthorized] = useState(false);
  const [busy, setBusy] = useState(false);
  const endpoint = '/api/projects/' + encodeURIComponent(projectId) + '/voice-audition';
  useEffect(() => {
    const c = new AbortController();
    setBoard(null);
    setAuthorized(false);
    setMessage('');
    (async () => {
      try {
        const reply = await fetch(endpoint + '?' + new URLSearchParams({ shot: String(shot), emotion }), {
          signal: c.signal,
          cache: 'no-store',
          headers: headers(),
        });
        const data = await reply.json();
        if (!c.signal.aborted) {
          if (reply.ok) setBoard(data);
          else setMessage(data.message || '无法读取试音记录。');
        }
      } catch {
        if (!c.signal.aborted) setMessage('无法读取对白，请重试。');
      }
    })();
    return () => c.abort();
  }, [endpoint, shot, emotion, refresh]);
  const selected = board?.current.find((sample) => sample.voice === voice);
  const pending = selected?.state === 'pending' && Date.now() - Date.parse(selected.recordedAt) < 900000;
  async function submit() {
    if (
      !authorized ||
      !board ||
      busy ||
      pending ||
      selected?.audioUrl ||
      board.line.shot !== shot ||
      board.line.emotion !== emotion
    )
      return;
    setBusy(true);
    setMessage('');
    try {
      const reply = await fetch(endpoint, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          shot,
          emotion,
          voice,
          revision: board.line.revision,
          authorized,
          retryAt: selected?.recordedAt,
        }),
      });
      const data = await reply.json();
      if (!reply.ok) setMessage((data.message || '未确认试音结果。') + ' 请先刷新。');
      else setBoard(data);
    } catch {
      setMessage('未确认结果。请先刷新，避免重复计费。');
    } finally {
      setAuthorized(false);
      setBusy(false);
    }
  }
  return (
    <section
      aria-label="对白试音池"
      className="mt-2 min-w-0 space-y-2 rounded-md border border-cyan-300/20 p-2 text-white/80"
    >
      <p>对白试音池 · 只生成对比样本，不替换配音或修改定音。</p>
      <fieldset disabled={busy} className="flex min-w-0 flex-wrap items-center gap-2">
        <select
          aria-label="试音镜号"
          value={shot}
          onChange={(e) => setShot(Number(e.target.value))}
          className="rounded bg-[#20202a] p-2"
        >
          {shots.map((s) => (
            <option key={s} value={s}>
              镜 {s}
            </option>
          ))}
        </select>
        <select
          aria-label="试音情绪"
          value={emotion}
          onChange={(e) => setEmotion(e.target.value)}
          className="rounded bg-[#20202a] p-2"
        >
          {EMOTION_LABELS.map((e) => (
            <option key={e}>{e}</option>
          ))}
        </select>
        <button type="button" className={btn} onClick={() => setRefresh((n) => n + 1)}>
          刷新试音
        </button>
      </fieldset>
      {message && (
        <p role="status" className="text-amber-200">
          {message}
        </p>
      )}
      {!message && !board && <p>读取原文和历史中…</p>}
      {board && (
        <>
          <div className="space-y-1 break-words">
            <p>字幕 · {board.line.text}</p>
            <p className="text-cyan-100">朗读 · {board.line.spoken}</p>
            <p>
              {board.line.language} · {emotion} ·{' '}
              {board.line.demo
                ? '演示信号，仅验证时长，无法比较真人音色'
                : '交给配置的语音引擎，实际价格和支持情况以供应商为准。'}
            </p>
          </div>
          <select
            aria-label="对比音色"
            value={voice}
            disabled={busy}
            onChange={(e) => {
              setVoice(e.target.value);
              setAuthorized(false);
            }}
            className="w-full min-h-9 rounded bg-[#20202a] px-2"
          >
            {VOICE_CATALOG.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label} · {v.tone}
              </option>
            ))}
          </select>
          {selected?.audioUrl ? (
            <p className="text-cyan-200">已有相同试音，可直接重听。</p>
          ) : pending ? (
            <p>正在生成，请勿重复提交。</p>
          ) : (
            <>
              {selected && <p className="text-amber-200">旧请求可能产生费用，再次提交前请核对账单。</p>}
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={authorized}
                  onChange={(e) => setAuthorized(e.target.checked)}
                  disabled={busy}
                />
                我有权使用此音色和对白，并同意本次试音
              </label>
              <button
                type="button"
                className={btn + ' text-cyan-200'}
                disabled={busy || !authorized || !!message}
                onClick={submit}
              >
                {busy
                  ? '正在生成…'
                  : (selected ? '再次试音' : '生成试音') + ' · 预估 ¥' + board.line.estimatedCny.toFixed(2)}
              </button>
            </>
          )}
          <div className="grid min-w-0 grid-cols-1 gap-2 lg:grid-cols-2">
            {board.current.map((m) => (
              <Sample key={m.id} entry={m} />
            ))}
          </div>
          {!!board.history.length && (
            <details>
              <summary className="cursor-pointer">历史试音 · {board.history.length}</summary>
              {board.history.map((m) => (
                <Sample key={m.id} entry={m} />
              ))}
            </details>
          )}
        </>
      )}
    </section>
  );
}
