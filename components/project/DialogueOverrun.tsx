'use client';

import { useEffect, useState } from 'react';
import { getToken } from '@/lib/auth';
import type { overrunReview } from '@/lib/overrun-preview';
import { estimateSpeechSec } from '@/lib/tts-prosody';

type Report = Awaited<ReturnType<typeof overrunReview>>['report'];
const choices = { keep: '保留原速', extend: '延长画面', rewrite: '改写短稿' };
type Choice = keyof typeof choices;
type Review = {
  report: Report;
  edit: boolean;
  download: boolean;
  decisions: { id: string; choice: Choice; stale: boolean; draft: string }[];
};
const sec = (ms: number) => (ms / 1000).toFixed(3) + ' 秒';
function headers() {
  const token = getToken();
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) };
}
const btn = 'border border-white/20 px-2 py-1 rounded disabled:opacity-40';
export function DialogueOverrun({ projectId, shotNumber }: { projectId: string; shotNumber: number }) {
  const url = '/api/projects/' + encodeURIComponent(projectId) + '/dialogue-overrun';
  const [review, setReview] = useState<Review | null>(null);
  const [choice, setChoice] = useState<Choice>('keep');
  const [copy, setCopy] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ url: string; video: boolean } | null>(null);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  const report = review?.report;
  const film = choice === 'extend';
  async function inspect(saved = false) {
    setBusy(true);
    setNotice('');
    setPreview(null);
    try {
      const r = await fetch(url + '?shot=' + shotNumber, { headers: headers(), cache: 'no-store' });
      const data = await r.json();
      if (!r.ok) {
        setNotice(data.message);
        return;
      }
      if (!report || report.revision !== data.report.revision) {
        setCopy(data.report.text);
        setChoice('keep');
      }
      setReview(data);
      if (saved) setNotice('已保存处理意见，项目原稿、成片和相邻入点未改动。');
    } catch {
      setNotice('读取失败，请重试。');
    } finally {
      setBusy(false);
    }
  }
  async function act(media: boolean) {
    if (!report) return;
    setBusy(true);
    setNotice('');
    setPreview(null);
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          revision: report.revision,
          shot: shotNumber,
          choice,
          copy,
          preview: media ? (film ? 'video' : 'audio') : undefined,
        }),
      });
      if (!r.ok) {
        setNotice((await r.json()).message);
        return;
      }
      if (media) setPreview({ url: URL.createObjectURL(await r.blob()), video: film });
      else await inspect(true);
    } catch {
      setNotice('未能确认结果，请重新核对。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      aria-label="对白超时处理"
      className="space-y-2 p-2 rounded-md bg-black/20 text-[11px] text-white/75"
    >
      <button type="button" disabled={busy} className={btn} onClick={() => inspect()}>
        {report ? '重新核对' : '检查对白时长'}
      </button>
      {review && report && (
        <>
          <p className="break-words">
            {report.speaker || '未标角色'} · {report.text}
          </p>
          <p>
            计划镜长 {sec(report.durationMs)} · 录音含入点 {sec(report.voiceMs)}
          </p>
          <p className={report.overMs ? 'text-amber-200' : 'text-emerald-300'}>
            {report.overMs ? '超出 ' + sec(report.overMs) : '录音未超时'}
          </p>
          {report.next && (
            <p>
              下一句 · 镜 {report.next.shot} {report.next.speaker} 仍从全片 {sec(report.next.entryMs)}进入
            </p>
          )}
          {report.conflicts.map((c) => (
            <p key={c.shot} className="text-amber-200">
              与镜 {c.shot} {c.speaker} 的入点冲突 · 越过入点 {sec(c.overlapMs)}
            </p>
          ))}
          <fieldset disabled={busy} className="flex flex-wrap gap-1.5">
            {Object.entries(choices).map(([value, text]) => (
              <button
                key={value}
                type="button"
                className={btn + (value === choice ? ' text-cyan-200 bg-cyan-400/10' : '')}
                aria-pressed={choice === value}
                disabled={value === 'extend' && (!report.overMs || !report.localVideo)}
                onClick={() => {
                  setChoice(value as Choice);
                  setPreview(null);
                  setNotice('');
                }}
              >
                {text}
              </button>
            ))}
          </fieldset>
          {!report.localVideo && !!report.overMs && (
            <p>延长预览需要本地 MP4 画面。仍可听取完整原声或保存短稿。</p>
          )}
          {choice === 'rewrite' ? (
            <>
              <textarea
                className="w-full bg-white/10 p-2 rounded"
                aria-label="对白短稿"
                maxLength={500}
                value={copy}
                onChange={(e) => setCopy(e.target.value)}
              />
              <p>
                预估朗读 {estimateSpeechSec(copy).toFixed(2)} 秒，未重新配音。采纳前请核对发音和表演节奏。
              </p>
            </>
          ) : (
            <>
              <p>
                {film
                  ? '从原画面末帧定格至 ' + sec(report.extendedMs) + '，使用完整原声。'
                  : '原速保留整句，超出镜长的部分仍需在剪辑中处理。'}
              </p>
              {review.download && (
                <button type="button" className={btn} disabled={busy} onClick={() => act(true)}>
                  {film ? '生成定格预览' : '试听完整原声'}
                </button>
              )}
            </>
          )}
          {preview && (
            <div className="space-y-2">
              {preview.video ? (
                <video className="w-full max-h-72" controls src={preview.url} playsInline />
              ) : (
                <audio className="h-9 w-full" controls src={preview.url} />
              )}
              <a
                className="text-cyan-200 underline"
                href={preview.url}
                download={'shot-' + shotNumber + (preview.video ? '.mp4' : '.wav')}
              >
                下载单镜文件
              </a>
            </div>
          )}
          {review.edit && (
            <button
              type="button"
              disabled={busy || (choice === 'rewrite' && (!copy.trim() || copy.trim() === report.text))}
              className={btn}
              onClick={() => act(false)}
            >
              保存处理意见
            </button>
          )}
          <p>只导出单镜或保存意见。不会覆盖整片和原始台词，也不会移动下一句。</p>
          {review.decisions.map((note) => (
            <p key={note.id} className="break-words">
              {note.stale ? '旧稿' : '已记录'} · {choices[note.choice]} {note.draft}
            </p>
          ))}
        </>
      )}
      {(busy || notice) && (
        <p role="status" className="text-amber-200">
          {busy ? '核对中…' : notice}
        </p>
      )}
    </section>
  );
}
