'use client';

/**
 * v9.6.8 — 「存为模板」(阶段十六 T2)。把当前项目沉淀成可复用模板上架市场。
 * POST /api/projects/[id]/save-template(读画风/锁定角色/分镜/质量信号 → extractTemplate → 落库)。
 */
import { useState } from 'react';
import { Stack, CircleNotch } from '@phosphor-icons/react';

export function SaveTemplateButton({ projectId }: { projectId: string }) {
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState(false);

  const save = async () => {
    setSaving(true); setMsg(null); setErr(false);
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('qfmj-token') : null;
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/save-template`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ visibility: 'public' }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
      setPreview(false);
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
          onClick={() => { setPreview(!preview); setMsg(null); }}
          disabled={saving}
          className="cinema-btn cinema-btn-primary !px-3 !py-1.5 !text-[11px] inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
        >
          {saving ? <CircleNotch className="w-3.5 h-3.5 animate-spin" /> : <Stack className="w-3.5 h-3.5" />}
          {preview ? '取消' : '存为模板'}
        </button>
      </div>
      {preview && <div className="mt-3 space-y-3 text-xs leading-5" aria-label="模板发布预检">
        <p>将公开内置画风、镜数、质量分及各类元素数量。模板标题由系统生成。</p>
        <p>原片名、作者、分镜图、视频、角色参考、台词、提示词、音色与授权信息均不公开。已有项目保持原样。</p>
        <button type="button" disabled={saving} className="cinema-btn cinema-btn-primary" onClick={save}>
          {saving ? '发布中…' : '确认匿名发布'}
        </button>
      </div>}
      {msg && <div className={`text-[11px] mt-2 ${err ? 'text-rose-400' : 'text-emerald-400'}`}>{msg}</div>}
    </div>
  );
}
