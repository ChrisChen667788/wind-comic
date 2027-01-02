'use client';
import { useState, useRef } from 'react';
import { trials, type Trial } from '@/lib/trial-scenes';
import { boardArt, targets } from '@/lib/trial-art';
import { trialPackage } from '@/lib/trial-handoff';
export function TrialPackages({
  disabled,
  preview,
  preparing,
}: {
  disabled: boolean;
  preparing: (value: boolean) => void;
  preview: (file: File) => Promise<void>;
}) {
  const [id, select] = useState<Trial>('drama');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<number[]>([]);
  const running = useRef(false),
    current = trials[id];
  async function useExample(save: boolean) {
    if (running.current || disabled) return;
    running.current = true;
    setBusy(true);
    preparing(true);
    setError(false);
    try {
      const bytes = await trialPackage(id);
      const file = new File([Uint8Array.from(bytes)], 'wind-comic-study-' + id + '.zip', {
        type: 'application/zip',
      });
      if (!save) {
        await preview(file);
        return;
      }
      const a = document.createElement('a'),
        url = URL.createObjectURL(file);
      try {
        a.href = url;
        a.download = file.name;
        a.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
    } catch {
      setError(true);
    } finally {
      running.current = false;
      setBusy(false);
      preparing(false);
    }
  }
  return (
    <details className="my-3 min-w-0 rounded-xl border border-white/15 p-3 text-sm leading-6" lang="zh-CN">
      <summary className="cursor-pointer font-medium">试用示范工程 · 五种场景</summary>
      <p className="my-2 text-neutral-300">
        原创示意分镜，不含实拍、配音或生成视频。可离线下载交接包。预览后还需确认才会创建项目。
      </p>
      <select
        className="min-h-11 max-w-full rounded-lg border border-white/25 bg-neutral-900 px-3 text-white"
        aria-label="示范场景"
        value={id}
        disabled={busy || disabled}
        onChange={(e) => {
          select(e.target.value as Trial);
          setChecked([]);
          setError(false);
        }}
      >
        {(Object.keys(trials) as Trial[]).map((k) => (
          <option key={k} value={k}>
            {trials[k].label} · {trials[k].title}
          </option>
        ))}
      </select>
      <p className="mt-3">
        目标 {current.ratio} · 10 秒 · {current.style}
      </p>
      <p className="text-sm text-neutral-300">请在合成时核对画幅。勾选只用于本次自查，不随工程导出。</p>
      <div className="my-3 grid gap-3 sm:grid-cols-3">
        {current.shots.map((s, i) => (
          <label
            key={id + i}
            className="grid min-w-0 cursor-pointer grid-cols-[32%_1fr] items-center gap-2 rounded-lg border border-white/15 p-2 has-[:checked]:border-amber-200 sm:grid-cols-1 sm:content-start"
          >
            <img
              alt={s}
              className="mx-auto h-28 w-full object-contain sm:h-40"
              src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(boardArt(id, i).svg)}
            />
            <span className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1 size-4 shrink-0"
                checked={checked.includes(i)}
                onChange={(e) =>
                  setChecked(e.target.checked ? [...checked, i] : checked.filter((x) => x !== i))
                }
              />
              <span>
                镜 {i + 1} · {i === 1 ? 4 : 3} 秒<br />
                {targets[id][i]}
              </span>
            </span>
          </label>
        ))}
      </div>
      <p aria-live="polite" className="mb-3 text-amber-100">
        人工检查 {checked.length}/3 · {current.check}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          className="min-h-11 rounded-xl bg-amber-200 px-3 font-medium text-black"
          disabled={busy || disabled}
          type="button"
          onClick={() => void useExample(false)}
        >
          预览导入此示范
        </button>
        <button
          className="min-h-11 rounded-xl border border-white/30 px-3"
          disabled={busy || disabled}
          type="button"
          onClick={() => void useExample(true)}
        >
          下载示范 ZIP
        </button>
      </div>
      {error && <p role="alert">无法生成示范包。请使用支持 WebP 的浏览器，并通过 HTTPS 或本机地址打开。</p>}
    </details>
  );
}
