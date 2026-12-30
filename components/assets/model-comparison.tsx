'use client';

import { useEffect, useRef, useState } from 'react';
import { gradeOptions } from '@/lib/stage-grade';
import { MODEL_GRADES, toModelRef, type StageModel } from '@/lib/stage-models';
import type { ModelCreditLine } from '@/lib/repos/stage-credit-report';
import { getToken } from '@/lib/auth';

type Comparison = Pick<StageModel, 'id' | 'name' | 'size' | 'grade' | 'triangles'> & {
  credits: ModelCreditLine[];
  image: string;
};

function Credit({ line }: { line: ModelCreditLine }) {
  return (
    <li>
      {line.channel === 'api' ? 'API' : 'Studio'} ·{' '}
      {line.basis === 'reused'
        ? '复用 ' + line.amount + ' 次'
        : (line.basis === 'reported' ? '实扣 ' : '估算 ') + line.amount + ' 积分'}
    </li>
  );
}

export function ModelComparison({ model, items }: { model: StageModel; items: StageModel[] }) {
  const options = gradeOptions(items, toModelRef(model), model.category).filter((m) => m.id !== model.id);
  const [active, setActive] = useState('');
  const [result, setResult] = useState<Comparison[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const inflight = useRef<AbortController | null>(null);
  useEffect(() => {
    setResult([]);
    setError('');
    setLoading(false);
    return () => inflight.current?.abort();
  }, [items]);
  const other = options.find((m) => m.id === active) ?? options[0];
  if (!other)
    return <p className="text-xs opacity-70">同类别的模型设置相同分组后，可用同一机位比较尺寸和积分。</p>;
  async function compare() {
    inflight.current?.abort();
    const request = new AbortController();
    inflight.current = request;
    setLoading(true);
    setError('');
    setResult([]);
    try {
      const token = getToken();
      const query = new URLSearchParams({ left: model.id, right: other.id });
      const response = await fetch('/api/stage-models/compare?' + query, {
        signal: request.signal,
        cache: 'no-store',
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
      const data = await response.json();
      if (request.signal.aborted) return;
      if (!response.ok) return setError(data.error || '暂时无法比较，请重试。');
      if (
        data.models?.length !== 2 ||
        data.models[0].id !== model.id ||
        data.models[1].id !== other.id ||
        !data.models.every((m: Comparison) => m.image.startsWith('data:image/png;base64,'))
      )
        throw new Error();
      setResult(data.models);
    } catch {
      if (!request.signal.aborted) setError('比较失败，请检查连接后重试。');
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }
  return (
    <section
      aria-label="模型比较"
      className="min-w-0 space-y-2 rounded border border-[var(--cinema-border)] p-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <label className="min-w-0 max-w-full">
          与
          <select
            aria-label="对照模型"
            className="max-w-full rounded bg-[var(--cinema-bg)] p-1"
            value={other.id}
            onChange={(e) => {
              inflight.current?.abort();
              setActive(e.target.value);
              setResult([]);
              setError('');
              setLoading(false);
            }}
          >
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name} · {MODEL_GRADES[o.grade]} · {o.triangles} 面
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="rounded border border-[var(--cinema-amber)] px-2 py-1"
          disabled={loading}
          onClick={compare}
        >
          {loading ? '比较中…' : '同机位比较'}
        </button>
      </div>
      <p className="opacity-75">按已保存尺寸统一布光，只比较几何外形。读取已有积分记录，不发起生成。</p>
      {error && <p role="alert">{error}</p>}
      <div className="grid grid-cols-2 gap-2" aria-live="polite">
        {result.map((m) => (
          <figure key={m.id} className="min-w-0 break-words">
            <img
              width={400}
              height={400}
              className="w-full rounded"
              alt={m.name + ' · ' + MODEL_GRADES[m.grade]}
              src={m.image}
            />
            <figcaption>
              {m.name} · {MODEL_GRADES[m.grade]} · {m.triangles} 面<p>宽 × 高 × 深（米）</p>
              <p>{[m.size.w, m.size.h, m.size.d].map((n) => Number(n.toPrecision(4))).join(' × ')}</p>
              {m.credits.length ? (
                <ul>
                  {m.credits.map((line) => (
                    <Credit key={line.channel + line.basis} line={line} />
                  ))}
                </ul>
              ) : (
                <p>无关联积分记录</p>
              )}
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}
