import { useEffect, useRef, useState } from 'react';
import { runTemplateSample, type SampleSettings } from '@/lib/template-sample';

export function TemplateSample({ chooseDuration, disabled, ...settings }: SampleSettings & {
  chooseDuration: (duration: string) => void;
  disabled: boolean;
}) {
  const [sample, show] = useState<ReturnType<typeof runTemplateSample>>();
  const [error, warn] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function run() {
    if (active.current) return;
    setBusy(true); show(undefined); warn('');
    const handle = new AbortController();
    active.current = handle;
    const timer = setTimeout(() => handle.abort(), 8000);
    try {
      const response = await fetch('/api/runtime/readiness', { signal: handle.signal, cache: 'no-store' });
      if (!response.ok) throw Error();
      const report = await response.json();
      if (!handle.signal.aborted) show(runTemplateSample(settings, report));
    } catch {
      warn('暂时无法验证模板，请重试。没有提交生成任务。');
    } finally {
      clearTimeout(timer);
      active.current = null;
      setBusy(false);
    }
  }
  return <section className="space-y-2 rounded-lg border border-white/15 p-3">
    <button type="button" className="underline underline-offset-4" disabled={busy || disabled} onClick={run}>
      {busy ? '检查中…' : '用合成剧本试跑两镜'}
    </button>
    <p>只读取引擎配置，不使用本次原稿，不调用生成接口。</p>
    {error && <p role="alert">{error}</p>}
    {sample && <div aria-live="polite" className="space-y-2 leading-5">
      <p>拆镜通过 · 共 {sample.seconds} 秒 · {settings.aspect || '沿用创作页画幅'}</p>
      {sample.shots.map((text, i) => <p key={i}>第 {i+1} 镜　{text}</p>)}
      {sample.demo && <p>演示模式只提供示意结果。真实引擎未验证。</p>}
      {!!sample.candidates.length && <p>首帧视频候选　{sample.candidates.join(' → ')}</p>}
      {sample.missing.map((name, i) => <p className="text-amber-200" key={name}>{name}。{sample.suggestions[i]}</p>)}
      {sample.alternatives.length > 0 && <div className="flex flex-wrap gap-2">
        {sample.alternatives.map(value => <button type="button" key={value} disabled={disabled}
          className="cinema-btn border border-white/20" onClick={() => chooseDuration(value)}>
          改为 {value} 单镜
        </button>)}
      </div>}
      <p className="opacity-70">只校验输入与首帧流程。实际模型权限、额度及生成质量仍需另行验证。</p>
    </div>}
  </section>;
}
