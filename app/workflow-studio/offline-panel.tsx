'use client';
import { useState } from 'react';
import { trials, simulateDelivery, type Trial, type OfflineDelivery } from '@/lib/offline-engine';

export function OfflinePanel({ disabled }: { disabled: boolean }) {
  const [key, select] = useState<Trial>('drama');
  const [result, show] = useState<OfflineDelivery | null>(null);
  const [busy, wait] = useState(false);
  const [error, say] = useState(false);
  async function run() {
    if (busy || disabled) return;
    wait(true);
    show(null);
    say(false);
    try {
      show(await simulateDelivery(key));
    } catch {
      say(true);
    } finally {
      wait(false);
    }
  }
  function download() {
    if (!result) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }),
    );
    link.download = 'wind-comic-simulated-' + key + '.json';
    try {
      document.body.appendChild(link);
      link.click();
    } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
  }
  return (
    <details className="mb-4 rounded-xl border border-white/15 p-3 text-sm leading-6">
      <summary className="cursor-pointer font-semibold">离线演练 · 五类模拟交付</summary>
      <p className="my-2 text-white/75">
        使用固定示例跑通九个步骤，不读取你的草稿或密钥。仅模拟分镜和时间线，不生成真实视频。
      </p>
      <fieldset disabled={busy || disabled} className="flex min-w-0 flex-wrap gap-2">
        <select
          aria-label="演练场景"
          className="min-h-11 max-w-full rounded-lg border border-white/20 bg-zinc-950 px-2"
          value={key}
          onChange={(e) => {
            select(e.target.value as Trial);
            show(null);
            say(false);
          }}
        >
          {(Object.keys(trials) as Trial[]).map((id) => (
            <option key={id} value={id}>
              {trials[id].label} · {trials[id].title}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="min-h-11 rounded-lg bg-indigo-200 px-3 text-zinc-950 disabled:opacity-60"
          onClick={run}
        >
          {busy ? '演练中…' : '运行离线示例'}
        </button>
      </fieldset>
      <div role="status">
        {error
          ? '演练未完成，请检查本地工作流。'
          : result
            ? '模拟结果 · ' + result.steps.length + ' 步 · ' + result.ratio + ' · 10 秒 · 未调用付费引擎'
            : ''}
      </div>
      {result && (
        <>
          <ol className="mt-2 grid gap-2 sm:grid-cols-3">
            {result.final.timeline.map((shot) => (
              <li className="rounded-lg border border-white/10 bg-white/5 p-3" key={shot.index}>
                <span className="text-xs text-indigo-200">
                  镜 {shot.index} · {shot.start}–{shot.end} 秒
                </span>
                <p>{shot.caption}</p>
              </li>
            ))}
          </ol>
          <p className="my-3">人工检查 · {result.final.review}</p>
          <button
            type="button"
            className="min-h-11 rounded-lg border border-indigo-200 px-3"
            onClick={download}
          >
            下载模拟记录
          </button>
        </>
      )}
    </details>
  );
}
