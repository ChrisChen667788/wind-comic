'use client';
import { useState } from 'react';
import type { SeriesPilot as Pilot } from '@/lib/repos/series-pilot';

export type Trial = { project: string; estimate: number };
export function SeriesPilot({
  pilot,
  trial,
  episodes,
  busy,
  start,
  review,
}: {
  pilot: Pilot | null;
  trial: Trial | null;
  episodes: { id: string; episode_number: number | null }[];
  busy: boolean;
  start: (id: string) => void;
  review: (decision: 'approve' | 'reject') => void;
}) {
  const [seen, setSeen] = useState(false);
  const [failed, setFailed] = useState(false);
  const number = episodes.find((ep) => ep.id === (trial?.project ?? pilot?.project))?.episode_number;
  if (!pilot && !trial) return null;
  return (
    <section
      className="mb-4 rounded-xl border border-cyan-300/20 bg-cyan-950/20 p-4 text-sm text-slate-200"
      aria-label="试制集"
    >
      <h2 className="font-medium text-cyan-200">先看一集{number != null ? ' · 第 ' + number + ' 集' : ''}</h2>
      <p className="my-2 text-xs leading-5 text-slate-300" role="status">
        {!pilot
          ? '可选试制。先看分镜与节奏，再决定是否启动整季。'
          : {
              running: '正在制作静音样片。其他集尚未启动。',
              review: '请播放样片，检查画面与节奏。确认只会解锁批量生成，正式制作仍需手动启动。',
              retry: '没有可验收的样片。请检查分镜图、时长、FFmpeg 与存储，修复后重新试制。',
              rejected: '已退回。批量生成保持暂停，改稿后可重新试制。',
              changed: '样片记录、剧集成员或集序已变化。请重新试制并审核。',
              approved: '样片审核通过。请按需启动批量生成，试制集也会制作正式版。',
            }[pilot.phase]}
      </p>
      {trial && (
        <>
          <p className="mb-3 text-xs leading-5">
            演示模式使用编号卡片。仅制作这一集的静音分镜样片，项目保持草稿。服务器用 FFmpeg
            合成，跳过视频模型和配音。文案和图片仍可能收费。预算预估 ¥{trial.estimate.toFixed(2)}
            ，实际以服务商账单为准。
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => start(trial.project)}
            className="rounded-lg bg-cyan-300 px-3 py-2 font-medium text-slate-950 disabled:opacity-40"
          >
            {pilot ? '重新试制' : '只试制这一集'}
          </button>
        </>
      )}
      {pilot?.phase === 'review' && pilot.url && (
        <>
          <video
            className="mb-3 max-h-80 w-full rounded-lg bg-black"
            src={pilot.url}
            controls
            preload="metadata"
            onPlaying={() => {
              setSeen(true);
              setFailed(false);
            }}
            onError={() => {
              setSeen(false);
              setFailed(true);
            }}
          />
          {failed && <p className="mb-2 text-amber-300">样片播放失败。请检查素材存储，或退回后重新试制。</p>}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !seen}
              onClick={() => review('approve')}
              className="rounded-lg bg-cyan-300 px-3 py-2 text-slate-950 disabled:opacity-40"
            >
              通过并解锁批量生成
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => review('reject')}
              className="rounded-lg border border-white/20 px-3 py-2 disabled:opacity-40"
            >
              退回试制集
            </button>
          </div>
        </>
      )}
    </section>
  );
}
