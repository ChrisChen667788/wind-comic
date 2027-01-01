'use client';
import { useSeriesCopy } from '@/components/series/messages';

/**
 * 新建系列向导(阶段二十六 · v12.22.0)。
 * 流程:① 填系列名 + 选锚点项目(可选,继承其主角/画风 → 跨集一致)
 *       ② AI 拆集(一句设定 + 集数 → LLM 出各集梗概,可逐集人工微调)或 手动逐集填
 *       ③ 创建系列(可勾选「立即批量生成」)→ 跳系列面板。
 */
import { seriesError } from '@/components/series/feedback';
import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { EpisodeBoundaries } from '@/components/series/EpisodeBoundaries';
import { getToken } from '@/lib/auth';
import { FilmSlate, CircleNotch as Loader2, Sparkle, Plus, Trash, ArrowLeft } from '@phosphor-icons/react';

interface Ep { title: string; premise: string }
interface Proj { id: string; title: string; status: string }

export default function NewSeriesWizard() {
  const ui = useSeriesCopy();
  const router = useRouter();
  const [seriesTitle, setSeriesTitle] = useState('');
  const [anchorProjectId, setAnchorProjectId] = useState('');
  const [projects, setProjects] = useState<Proj[]>([]);
  const [mode, setMode] = useState<'ai' | 'manual'>('ai');
  const [premise, setPremise] = useState('');
  const [episodeCount, setEpisodeCount] = useState(3);
  const [episodes, setEpisodes] = useState<Ep[]>([]);
  const [autoGen, setAutoGen] = useState(true);
  const [splitting, setSplitting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [err, setErr] = useState('');
  const [warn, setWarn] = useState<{ actual: number; goal: number }>(); // v12.24.0:拆集不足等软提示

  const authHeaders = useCallback((): Record<string, string> => {
    const t = getToken();
    return t ? { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` } : { 'Content-Type': 'application/json' };
  }, []);

  // 拉项目供锚点选择(优先已完成的 —— 有生成好的角色/画风可继承)
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/projects', { headers: authHeaders() });
        const body = await res.json();
        const arr: Proj[] = Array.isArray(body) ? body : (Array.isArray(body?.projects) ? body.projects : []);
        setProjects(arr.filter((p) => p && p.id));
      } catch { /* 静默 */ }
    })();
  }, [authHeaders]);

  const aiSplit = async () => {
    if (splitting || !premise.trim()) return;
    setSplitting(true); setErr(''); setWarn(undefined);
    try {
      const res = await fetch('/api/series/split', { method: 'POST', headers: authHeaders(), body: JSON.stringify({ premise: premise.trim(), episodeCount }) });
      const body = await res.json();
      if (!res.ok || !Array.isArray(body.episodes)) { setErr(seriesError(ui, body, ui('splitFailed', { status: res.status }))); return; }
      const eps = body.episodes.map((e: any) => ({ title: e.title || '', premise: e.premise || '' }));
      setEpisodes(eps);
      // v12.24.0:拆集不足提示 —— LLM 偶尔少拆,提醒用户「加一集」补足或重拆
      if (eps.length < episodeCount) {
        setWarn({ actual: eps.length, goal: episodeCount });
      }
    } catch (e) { setErr(e instanceof Error ? e.message : ui('requestFailed')); }
    finally { setSplitting(false); }
  };

  const setEp = (i: number, patch: Partial<Ep>) => setEpisodes((es) => es.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  const addEp = () => setEpisodes((es) => [...es, { title: '', premise: '' }]);
  const removeEp = (i: number) => setEpisodes((es) => es.filter((_, j) => j !== i));

  const validEpisodes = episodes.filter((e) => e.premise.trim());

  const create = async () => {
    if (creating || validEpisodes.length === 0) return;
    setCreating(true); setErr('');
    try {
      const res = await fetch('/api/series', {
        method: 'POST', headers: authHeaders(),
        body: JSON.stringify({
          seriesTitle: seriesTitle.trim() || ui('defaultTitle'),
          anchorProjectId: anchorProjectId || undefined,
          episodes: validEpisodes.map((e) => ({ title: e.title.trim() || undefined, premise: e.premise.trim() })),
        }),
      });
      const body = await res.json();
      if (!res.ok || !body.seriesId) { setErr(seriesError(ui, body, ui('createFailed', { status: res.status }))); setCreating(false); return; } // v12.23.0:错误路径复位,防按钮卡死
      if (autoGen) {
        await fetch(`/api/series/${encodeURIComponent(body.seriesId)}/generate`, { method: 'POST', headers: authHeaders(), body: '{}' }).catch(() => {});
      }
      router.push(`/dashboard/series/${encodeURIComponent(body.seriesId)}`);
    } catch (e) { setErr(e instanceof Error ? e.message : ui('requestFailed')); setCreating(false); }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      <Link href="/dashboard/series" className="inline-flex items-center gap-1.5 text-sm text-gray-400 hover:text-white mb-6"><ArrowLeft className="w-4 h-4" /> {ui('mySeries')}</Link>
      <div className="flex items-center gap-3 mb-6">
        <div className="w-10 h-10 rounded-xl bg-cyan-500/15 grid place-items-center"><FilmSlate className="w-6 h-6 text-cyan-400" /></div>
        <h1 className="text-xl font-bold text-white">{ui('wizard')}</h1>
      </div>

      {/* 系列名 + 锚点 */}
      <label htmlFor="series-name" className="block text-xs text-gray-400 mb-1">{ui('titleLabel')}</label>
      <input id="series-name" value={seriesTitle} onChange={(e) => setSeriesTitle(e.target.value)} placeholder={ui('titleHint')}
        className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white mb-4 outline-none focus:border-cyan-500/40" />

      <label htmlFor="series-anchor" className="block text-xs text-gray-400 mb-1">{ui('anchor')}</label>
      <select id="series-anchor" value={anchorProjectId} onChange={(e) => setAnchorProjectId(e.target.value)}
        className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white mb-5 outline-none focus:border-cyan-500/40">
        <option value="">{ui('noAnchor')}</option>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.title || p.id}{p.status === 'completed' ? ' ✓' : ''}</option>)}
      </select>

      {/* 模式切换 */}
      <div className="flex gap-2 mb-4">
        {(['ai', 'manual'] as const).map((m) => (
          <button key={m} onClick={() => setMode(m)}
            className={`px-3 py-1.5 rounded-lg text-xs border transition-colors ${mode === m ? 'border-cyan-500/40 text-cyan-300 bg-cyan-500/10' : 'border-white/10 text-gray-400 hover:text-white'}`}>
            {m === 'ai' ? ui('auto') : ui('manual')}
          </button>
        ))}
      </div>

      {mode === 'ai' && (
        <div className="bg-white/5 border border-white/10 rounded-xl p-4 mb-5">
          <label htmlFor="series-premise" className="block text-xs text-gray-400 mb-1">{ui('premise')}</label>
          <textarea id="series-premise" value={premise} onChange={(e) => setPremise(e.target.value)} rows={2} placeholder={ui('premiseHint')}
            className="w-full bg-black/30 border border-white/10 rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-cyan-500/40 mb-3" />
          <div className="flex items-center gap-3">
            <label htmlFor="series-count" className="text-xs text-gray-400">{ui('episodeCount')}</label>
            <input id="series-count" type="number" min={1} max={50} value={episodeCount} onChange={(e) => setEpisodeCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
              className="w-20 bg-black/30 border border-white/10 rounded-lg px-2 py-1.5 text-sm text-white outline-none" />
            <button onClick={aiSplit} disabled={splitting || !premise.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-500 text-white text-xs font-medium disabled:opacity-40 ml-auto">
              {splitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkle className="w-4 h-4" />} {ui('split')}
            </button>
          </div>
        </div>
      )}

      <EpisodeBoundaries
        disabled={creating || splitting}
        filled={episodes.some((ep) => !!(ep.premise.trim() || ep.title.trim()))}
        apply={(next) => {
          setMode('manual');
          setEpisodes(next);
          setAutoGen(false);
          setWarn(undefined);
          setErr('');
        }}
      />

      {/* 各集梗概(可编辑,AI 拆完或手动填)*/}
      {(episodes.length > 0 || mode === 'manual') && (
        <div className="space-y-2 mb-5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-gray-400">{ui('outlines')}</span>
            <button onClick={addEp} className="inline-flex items-center gap-1 text-xs text-cyan-300 hover:text-cyan-200"><Plus className="w-3.5 h-3.5" />{ui('add')}</button>
          </div>
          {episodes.map((ep, i) => (
            <div key={i} className="bg-white/5 border border-white/10 rounded-xl p-3">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-cyan-400 font-bold text-xs shrink-0">{ui('episode', { n: i + 1 })}</span>
                <input value={ep.title} onChange={(e) => setEp(i, { title: e.target.value })} placeholder={ui('episodeTitle')}
                  className="min-w-0 flex-1 bg-black/30 border border-white/10 rounded px-2 py-1 text-xs text-white outline-none" />
                <button aria-label={ui('removeEpisode', { n: i + 1 })} onClick={() => removeEp(i)} className="text-gray-500 hover:text-red-400 shrink-0"><Trash className="w-3.5 h-3.5" /></button>
              </div>
              <textarea value={ep.premise} onChange={(e) => setEp(i, { premise: e.target.value })} rows={2} placeholder={ui('episodeSummary')}
                className="w-full bg-black/30 border border-white/10 rounded px-2 py-1.5 text-xs text-white outline-none focus:border-cyan-500/40" />
            </div>
          ))}
          {episodes.length === 0 && mode === 'manual' && <button onClick={addEp} className="text-xs text-cyan-300">{ui('first')}</button>}
        </div>
      )}

      {warn && <div className="mb-3 text-[13px] text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2">⚠️ {ui('shortSplit', warn)}</div>}
      {err && <div className="mb-4 text-[13px] text-red-300 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">{err}</div>}

      <label className="flex items-center gap-2 text-xs text-gray-400 mb-4">
        <input type="checkbox" checked={autoGen} onChange={(e) => setAutoGen(e.target.checked)} /> {ui('immediate')}
      </label>

      <button onClick={create} disabled={creating || splitting || validEpisodes.length === 0}
        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-500 text-white text-sm font-medium disabled:opacity-40">
        {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <FilmSlate className="w-4 h-4" />}
        {ui('create')}{validEpisodes.length > 0 ? ` (${ui('count', { n: validEpisodes.length })})` : ''}
      </button>
    </div>
  );
}
