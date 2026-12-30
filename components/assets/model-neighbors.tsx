'use client';
import { useState, useEffect, useRef } from 'react';
import { getToken } from '@/lib/auth';
import type { SimilarModel } from '@/lib/model-neighbors';
import { MODEL_CATEGORIES, MODEL_GRADES, type StageModel } from '@/lib/stage-models';

export function ModelNeighbors({
  source,
  models,
  onPick,
  onClose,
}: {
  source: StageModel;
  models: StageModel[];
  onPick?: (model: StageModel) => void;
  onClose: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<{ matches: SimilarModel[]; omitted: number }>();
  const [error, setError] = useState('');
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
    const controller = new AbortController();
    setData(undefined);
    setError('');
    const token = getToken();
    void (async () => {
      try {
        const r = await fetch('/api/stage-models/' + encodeURIComponent(source.id) + '/similar', {
          signal: controller.signal,
          cache: 'no-store',
          headers: token ? { Authorization: 'Bearer ' + token } : {},
        });
        const body = await r.json();
        if (controller.signal.aborted) return;
        if (!r.ok || !Array.isArray(body.matches)) {
          setError(body.error || '无法读取相似模型。');
          return;
        }
        setData(body);
      } catch {
        if (!controller.signal.aborted) setError('检索失败，请检查连接。');
      }
    })();
    return () => controller.abort();
  }, [attempt, source.id, models]);
  const found = data?.matches.flatMap(({ id, reasons }) => {
    const m = models.find((item) => item.id === id && item.category === source.category);
    return m ? [{ m, reasons }] : [];
  });
  return (
    <section
      className="min-w-0 rounded border border-[var(--cinema-border)] p-2 text-xs"
      aria-label="相似模型"
    >
      <div className="flex justify-between gap-2">
        <h3 tabIndex={-1} ref={title} className="break-all">
          与「{source.name}」相似的{MODEL_CATEGORIES[source.category]}
        </h3>
        <button type="button" onClick={onClose} className="shrink-0 underline">
          关闭检索
        </button>
      </div>
      <p className="my-1 opacity-75">
        在我的模型和自带白模中查找。同一文件优先，其次是可用白模。只核对本地文件，最多显示六件。
      </p>
      {error ? (
        <p role="alert">
          {error}{' '}
          <button type="button" className="underline" onClick={() => setAttempt((n) => n + 1)}>
            重试
          </button>
        </p>
      ) : !found ? (
        <p role="status">正在核对文件…</p>
      ) : !found.length ? (
        <p>未找到本地可复用的相似模型。</p>
      ) : (
        <ul>
          {found.map(({ m, reasons }) => (
            <li key={m.id} className="flex items-center gap-2 border-t border-[var(--cinema-border)] py-2">
              <img className="h-12 w-12 shrink-0 rounded bg-white object-contain" src={m.thumbnail} alt="" />
              <div className="min-w-0 grow break-all">
                <p>
                  {m.name} · {MODEL_GRADES[m.grade]} · {m.builtin ? '自带' : '我的'}
                </p>
                <p>{[m.size.w, m.size.h, m.size.d].map((s) => Number(s.toPrecision(3))).join(' × ')} 米</p>
                <p className="opacity-80">{reasons.join('，')}</p>
              </div>
              {onPick && (
                <button
                  type="button"
                  className="shrink-0 rounded border border-[var(--cinema-amber)] p-1"
                  aria-label={'复用' + m.name}
                  onClick={() => onPick(m)}
                >
                  摆上台
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!!data?.omitted && <p>有 {data.omitted} 件候选未能在本地核实，可能仅存于远端或超出读取限额。</p>}
    </section>
  );
}
