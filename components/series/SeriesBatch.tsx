'use client';
import { useState } from 'react';
import {
  planSeriesBatch,
  centsFromText,
  type BatchRow,
  type BatchOffer,
  type BatchSelection,
} from '@/lib/series-batch-plan';

const price = (amount: number) => '¥' + (amount / 100).toFixed(2);
export function SeriesBatch({
  rows,
  offer,
  force,
  busy,
  start,
  close,
  only,
}: {
  rows: BatchRow[];
  offer: BatchOffer;
  force: boolean;
  busy: boolean;
  start: (selection: BatchSelection) => void;
  close: () => void;
  only?: string;
}) {
  const available = rows.filter((e) =>
    force ? e.status !== 'active' : e.status === 'draft' || e.status === 'failed',
  );
  const [ids, setIds] = useState(() => available.filter((e) => !only || only === e.id).map((e) => e.id));
  const [limit, setLimit] = useState(() => ((offer.unitCents * ids.length) / 100).toFixed(2));
  const [parallel, setParallel] = useState(1);
  const request = { ids, revision: offer.revision, limitCents: centsFromText(limit), parallel };
  const plan = planSeriesBatch(rows, offer, request, force);
  const allowed = new Set(plan?.selected.map((e) => e.id));
  return (
    <section
      aria-label="批量生成预览"
      className="mb-4 rounded-xl border border-white/15 p-4 text-sm text-gray-200"
    >
      <h2 className="mb-2 font-medium">{force ? '重做预览 · 包含已完成集' : '批量生成预览'}</h2>
      <p className="text-xs leading-5 text-gray-300">
        按每集 8 镜、每镜 6
        秒粗估。按集序分配本次预算，超出的集保持原状。上限控制本次预估，实际费用取决于成片和服务商计费。
      </p>
      <div className="mt-3 flex flex-wrap gap-3">
        <label className="grid gap-1">
          本次预估上限（元）
          <input
            className="w-40 rounded-lg border border-white/20 bg-black/20 px-2 py-2"
            value={limit}
            inputMode="decimal"
            onChange={(e) => setLimit(e.target.value)}
            aria-invalid={request.limitCents < 0}
          />
        </label>
        <label className="grid gap-1">
          最多同时制作
          <select
            className="rounded-lg bg-slate-800 px-2 py-2"
            value={parallel}
            onChange={(e) => setParallel(Number(e.target.value))}
          >
            {Array.from({ length: offer.parallel }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1} 集
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="mt-2 text-xs text-gray-400">
        {offer.queue ? '持久队列对同一账号逐集执行。' : '服务器并发上限为 ' + offer.parallel + ' 集。'}
      </p>
      <div className="my-2 flex gap-4 text-cyan-200">
        <button type="button" onClick={() => setIds(available.map((e) => e.id))}>
          全选
        </button>
        <button type="button" onClick={() => setIds([])}>
          清空选择
        </button>
      </div>
      <div className="max-h-64 overflow-y-auto">
        {available.map((e) => (
          <label key={e.id} className="flex cursor-pointer items-center gap-2 border-t border-white/10 py-2">
            <input
              type="checkbox"
              aria-label={'选择第 ' + e.episode_number + ' 集'}
              checked={ids.includes(e.id)}
              onChange={(ev) => setIds(ev.target.checked ? [...ids, e.id] : ids.filter((i) => i !== e.id))}
            />
            <span className="min-w-0 flex-1 break-words">
              第 {e.episode_number} 集 · {e.title}
            </span>
            <span className="text-xs tabular-nums">{price(offer.unitCents)}</span>
            <span className="w-14 shrink-0 text-right text-xs text-amber-200">
              {!ids.includes(e.id) ? '未选择' : allowed.has(e.id) ? '本次' : '暂缓'}
            </span>
          </label>
        ))}
      </div>
      <p role="status" className="my-3 text-sm">
        {request.limitCents < 0
          ? '请输入 0 至 100 万元，最多两位小数。'
          : !plan
            ? '请选择剧集。'
            : !plan.selected.length
              ? '本次上限不足以启动一集。'
              : '本次 ' +
                plan.selected.length +
                ' 集，预估 ' +
                price(plan.estimateCents) +
                '，暂缓 ' +
                plan.deferred.length +
                ' 集。'}
      </p>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={busy || !plan?.selected.length}
          onClick={() => start(request)}
          className="rounded-lg bg-cyan-300 px-3 py-2 text-slate-950 disabled:opacity-40"
        >
          {force ? '确认重做所选集' : '确认生成所选集'}
        </button>
        <button type="button" disabled={busy} onClick={close}>
          取消
        </button>
      </div>
    </section>
  );
}
