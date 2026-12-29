'use client';
import { useState, useEffect } from 'react';
import type { BatchOffer, BatchRow, BatchSelection } from '@/lib/series-batch-plan';

type Info = {
  project: string;
  status: string;
  saved: string;
  stage: string;
  queueStage: string | null;
  rendered: number;
  shots: number;
  pending: boolean;
  canResume: boolean;
};
export function SeriesRecovery({
  rows,
  seriesId,
  auth,
  offer,
  busy,
  held,
  resume,
}: {
  rows: BatchRow[];
  seriesId: string;
  auth: () => Record<string, string>;
  offer: BatchOffer;
  busy: boolean;
  held: boolean;
  resume: (batch: BatchSelection) => void;
}) {
  const [id, setId] = useState('');
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const current = rows.find((e) => e.id === id);
  const status = current?.status;
  useEffect(() => {
    setInfo(null);
    setError('');
    if (!id || !status) return;
    const abort = new AbortController();
    async function check() {
      try {
        const r = await fetch(
          '/api/series/' + encodeURIComponent(seriesId) + '/recovery?project=' + encodeURIComponent(id),
          { headers: auth(), signal: abort.signal, cache: 'no-store' },
        );
        if (!r.ok) throw new Error();
        const result = await r.json();
        if (!abort.signal.aborted) setInfo(result);
      } catch {
        if (!abort.signal.aborted) setError('未能读取保存进度，请重新检查。');
      }
    }
    void check();
    return () => abort.abort();
  }, [id, status, seriesId, auth, refresh, offer.revision]);
  return (
    <section
      aria-label="逐集进度"
      className="mb-4 rounded-xl border border-white/10 p-4 text-sm text-gray-200"
    >
      <div className="flex flex-wrap items-center gap-3">
        <label className="min-w-0 flex-1">
          逐集进度与恢复
          <select
            className="mt-2 w-full rounded-lg bg-slate-800 p-2"
            value={current ? id : ''}
            onChange={(e) => setId(e.target.value)}
          >
            <option value="">选择要核对的剧集</option>
            {rows.map((e) => (
              <option key={e.id} value={e.id}>
                第 {e.episode_number} 集{e.status === 'failed' ? '（失败）' : ''} · {e.title}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={!current || busy}
          onClick={() => setRefresh((r) => r + 1)}
          className="mt-6 text-cyan-200 disabled:opacity-40"
        >
          重新检查
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-amber-300">
          {error}
        </p>
      )}
      {current && info?.project === current.id && (
        <div role="status" className="mt-3 space-y-2 text-xs leading-5 text-gray-300">
          <p>
            保存进度 · {info.stage}
            {info.queueStage ? '　最近队列步骤 · ' + info.queueStage : ''}
          </p>
          <p>已有记录 · {info.saved}</p>
          <p>
            非占位视频 {info.rendered} 镜，剧本 {info.shots} 镜。请在项目中核对素材是否仍可播放。
          </p>
          {info.pending ? (
            '已有任务排队或制作中，请勿重复启动。'
          ) : held ? (
            '请先完成试制审核。'
          ) : status !== 'failed' || !info.canResume ? (
            '仅失败集可以从这里恢复。'
          ) : (
            <>
              <p>
                只恢复所选集。沿用已保存步骤，缺失步骤可能收费。按整集保守预估 ¥
                {(offer.unitCents / 100).toFixed(2)}。
              </p>
              <button
                type="button"
                disabled={busy}
                className="rounded-lg bg-cyan-300 px-3 py-2 text-sm text-slate-950 disabled:opacity-40"
                onClick={() =>
                  resume({
                    ids: [id],
                    recover: id,
                    revision: offer.revision,
                    parallel: 1,
                    limitCents: offer.unitCents,
                  })
                }
              >
                恢复第 {current.episode_number} 集
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
