'use client';

import { TemplateSample } from './template-sample';
import { useState } from 'react';
import { PROJECT_ASPECTS } from '@/lib/video-aspect';
import { defaultShotDuration, shotDurations } from '@/lib/shot-video-capabilities';
import { resolveTemplateInputs, type TemplateInputs } from '@/lib/template-inputs';

export function TemplateInputsForm({ style, apply }: {
  style?: string;
  apply: (fields: TemplateInputs) => Promise<void>;
}) {
  const [idea, setIdea] = useState('');
  const [aspect, setAspect] = useState('');
  const [duration, setDuration] = useState<string>(defaultShotDuration);
  const [busy, setBusy] = useState(false);
  const [message, warn] = useState('');
  const checked = resolveTemplateInputs({ idea, aspect: aspect || undefined, duration }, style);
  return <form className="mt-2 space-y-3 rounded-lg bg-white/5 p-3 text-xs" onSubmit={async e => {
    e.preventDefault();
    if (!checked.ok || busy) return;
    warn('');
    setBusy(true);
    try { await apply(checked.fields); }
    catch (err) { warn(err instanceof Error ? err.message : '载入模板失败，请重试。'); }
    finally { setBusy(false); }
  }}>
    <label className="block">创意或剧本 · 必填 · 文本
      <textarea className="cinema-textarea mt-1 w-full" rows={3} required value={idea} disabled={busy}
        onChange={e => setIdea(e.target.value)} placeholder="粘贴自己的创意或原稿"/>
    </label>
    <label className="block">单镜时长 · 默认 {defaultShotDuration} · 秒
      <select className="cinema-input mt-1 w-full" value={duration} onChange={e => setDuration(e.target.value)} disabled={busy}>
        {shotDurations.map(s => <option key={s}>{s}</option>)}
      </select>
    </label>
    <label className="block">画幅 · 可选 · 宽高比
      <select className="cinema-input mt-1 w-full" value={aspect} onChange={e => setAspect(e.target.value)} disabled={busy}>
        <option value="">沿用创作页设置</option>
        {PROJECT_ASPECTS.map(a => <option key={a}>{a}</option>)}
      </select>
    </label>
    <TemplateSample key={JSON.stringify([duration, aspect, style])} {...{ duration, aspect, style }}
      disabled={busy} chooseDuration={value => { setDuration(value); warn(''); }}/>
    <p className="opacity-75">仅预填参数。创意留在本页内存，不传到模板市场。进入创作页后再决定是否开机。</p>
    {!checked.ok && <p className="text-amber-200" role="status">{checked.error}</p>}
    {message && <p className="text-rose-300" role="alert">{message}</p>}
    <button disabled={busy || !checked.ok} className="cinema-btn cinema-btn-primary disabled:opacity-50" type="submit">
      {busy ? '载入中…' : '预填到创作页'}
    </button>
  </form>;
}
