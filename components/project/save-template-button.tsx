'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

/**
 * v9.6.8 — 「存为模板」(阶段十六 T2)。把当前项目沉淀成可复用模板上架市场。
 * POST /api/projects/[id]/save-template(读画风/锁定角色/分镜/质量信号 → extractTemplate → 落库)。
 */
import { useState } from 'react';
import { PROJECT_ASPECTS } from '@/lib/video-aspect';
import { defaultShotDuration, shotDurations } from '@/lib/shot-video-capabilities';
import type { VersionDefaults } from '@/lib/template-revisions';
import { Stack, CircleNotch } from '@phosphor-icons/react';

export function SaveTemplateButton({ projectId }: { projectId: string }) {
  const uiText = useWorkbenchText();
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState(false);

  type Parent = { id: string; title: string; defaults?: VersionDefaults };
  const [options, setOptions] = useState<Parent[]>();
  const [loading, setLoading] = useState(false);
  const [parent, setParent] = useState('');
  const [duration, setDuration] = useState<string>(defaultShotDuration);
  const [aspect, setAspect] = useState('');
  const loadParents = async () => {
    setLoading(true); setMsg(null);
    try {
      const token = localStorage.getItem('qfmj-token');
      const res = await fetch('/api/templates?mine=1', { headers: token ? { Authorization: 'Bearer ' + token } : {} });
      if (!res.ok) throw Error();
      setOptions((await res.json()).templates);
    } catch { setErr(true); setMsg('原模板加载失败，请重试。'); }
    finally { setLoading(false); }
  };

  const save = async () => {
    setSaving(true); setMsg(null); setErr(false);
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('qfmj-token') : null;
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/save-template`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ visibility: 'public',
          ...(parent ? { revision: { parent, duration, aspect: aspect || undefined } } : {}) }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
      setPreview(false); setParent(''); setOptions(undefined);
      setMsg(`已匿名上架模板「${body.template?.title}」(质量 ${body.template?.quality})— 去「模板市场」可一键复用`);
    } catch (e) {
      setErr(true); setMsg(e instanceof Error ? e.message : '保存失败');
    } finally { setSaving(false); }
  };

  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm text-white/70 min-w-0">
          <Stack className="w-4 h-4 shrink-0" />
          <span className="truncate">将创作设置存为匿名模板</span>
        </div>
        <button
          onClick={() => { setPreview(!preview); setMsg(null); setParent(''); setOptions(undefined); }}
          disabled={saving || loading}
          className="cinema-btn cinema-btn-primary !px-3 !py-1.5 !text-[11px] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
        >
          {saving ? <CircleNotch className="w-3.5 h-3.5 animate-spin" /> : <Stack className="w-3.5 h-3.5" />}
          {preview ? uiText("取消") : uiText("存为模板")}
        </button>
      </div>
      {preview && <div className="mt-3 space-y-3 text-xs leading-5" aria-label="模板发布预检">
        <p>将公开内置画风、镜数、质量分及各类元素数量。模板标题由系统生成。</p>
        <p>原片名、作者、分镜图、视频、角色参考、台词、提示词、音色与授权信息均不公开。已有项目保持原样。</p>
        {!options ? <button type="button" disabled={loading || saving} onClick={loadParents} className="block underline">
          {loading ? '读取中…' : '从我的公开模板发布新版'}
        </button> : options.length === 0 ? <p>没有可更新的公开模板，本次将独立发布。</p>
          : <fieldset disabled={saving} className="min-w-0 space-y-2">
            <label className="block">原模板
              <select value={parent} className="cinema-input block w-full" onChange={e => {
                const source = options.find(t => t.id === e.target.value);
                setParent(source?.id ?? '');
                setDuration(source?.defaults?.duration ?? defaultShotDuration);
                setAspect(source?.defaults?.aspect ?? '');
              }}>
                <option value="">独立发布</option>
                {options.map(t => <option key={t.id} value={t.id}>v{t.defaults?.version ?? 1} · {t.id.slice(-6)} · {t.title}</option>)}
              </select>
            </label>
            {parent && <>
              <p>将公开两版的关联、默认时长和画幅。旧版仍可使用。</p>
              <label className="block">新版单镜时长
                <select className="cinema-input block w-full" value={duration} onChange={e => setDuration(e.target.value)}>
                  {shotDurations.map(s => <option key={s}>{s}</option>)}
                </select>
              </label>
              <label className="block">新版画幅
                <select className="cinema-input block w-full" value={aspect} onChange={e => setAspect(e.target.value)}>
                  <option value="">沿用创作页设置</option>
                  {PROJECT_ASPECTS.map(a => <option key={a}>{a}</option>)}
                </select>
              </label>
            </>}
          </fieldset>}
        <button type="button" disabled={saving || loading} className="cinema-btn cinema-btn-primary" onClick={save}>
          {saving ? '发布中…' : parent ? '确认发布新版' : '确认匿名发布'}
        </button>
      </div>}
      {msg && <div className={`text-[11px] mt-2 ${err ? 'text-rose-400' : 'text-emerald-400'}`}>{msg}</div>}
    </div>
  );
}
