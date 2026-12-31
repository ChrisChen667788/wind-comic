'use client';

import { useEffect, useState } from 'react';
import type { VersionSummary } from '@/lib/template-revisions';

type Pair = { current: VersionSummary; old: VersionSummary };
const money = (n: number | null) => n === null ? '待估' : '约 ¥' + n.toFixed(1);

export function TemplateVersionPicker({ id, selected, choose, disabled }: {
  id: string; selected: string; choose: (version: VersionSummary) => void; disabled: boolean;
}) {
  const [pair, setPair] = useState<Pair>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setFailed(false);
    (async () => {
      try {
        const response = await fetch('/api/templates/' + encodeURIComponent(id) + '?compare=1', { signal: ctrl.signal });
        const result = await response.json();
        if (!response.ok || result.current?.id !== id || !result.old?.id) throw Error();
        if (!ctrl.signal.aborted) setPair(result);
      } catch { if (!ctrl.signal.aborted) setFailed(true); }
    })();
    return () => ctrl.abort();
  }, [id, attempt]);

  if (failed) return <p role="alert">旧版暂不可用，仍可使用本版。
    <button type="button" className="underline" onClick={() => retry(n => n + 1)}>重试对比</button>
  </p>;
  if (!pair) return <p role="status">正在读取旧版…</p>;
  const { current, old } = pair;
  const delta = current.estimate === null || old.estimate === null ? null
    : Math.round((current.estimate - old.estimate) * 10) / 10;
  return <fieldset disabled={disabled} className="min-w-0 space-y-2">
    <legend className="font-medium">对比版本 · 切换会恢复对应参数，保留已填剧本</legend>
    <div className="grid grid-cols-2 gap-2">
      {[old, current].map(v => <button key={v.id} type="button" aria-pressed={selected === v.id}
        onClick={() => { if (selected !== v.id) choose(v); }}
        className="min-w-0 rounded-lg border border-white/20 px-2 py-2 text-left leading-5 break-words aria-pressed:border-amber-300 aria-pressed:bg-amber-300/10">
        <strong>{v === old ? '沿用旧版' : '使用本版'} v{v.version}</strong>
        <span className="block">{v.style || '自选画风'}</span>
        <span className="block">{v.duration} · {v.aspect ?? '沿用画幅'}</span>
        <span className="block">{v.shotCount ? v.shotCount + ' 镜 · ' + v.seconds + ' 秒' : '镜数待定'}</span>
        <span className="block">{money(v.estimate)}</span>
      </button>)}
    </div>
    <p>{delta === null ? '镜数不足，暂无法比较费用。' : delta === 0 ? '两版估算相同。'
      : '本版预计比旧版' + (delta > 0 ? '多' : '少') + ' ¥' + Math.abs(delta).toFixed(1) + '。'}</p>
    <p className="text-white/65">按模板镜数和默认时长，以方舟标准档及图像、音频均摊试算。实际分镜和账单随新剧本与引擎变化。原项目定稿保持不变。</p>
  </fieldset>;
}
