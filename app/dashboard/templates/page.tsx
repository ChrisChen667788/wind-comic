'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

/**
 * v9.6.8 — 模板市场页(阶段十六 T2)。浏览公开成片模板(画风+多参元素+节奏+质量分),
 * 校验输入后计数，仅把本次填写的创作参数交给创作工坊。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { stageTemplate, type TemplateInputs } from '@/lib/template-inputs';
import type { VersionDefaults } from '@/lib/template-revisions';
import { TemplateInputsForm } from '@/components/create/template-inputs';
import { useAuth } from '@/components/auth-provider';
import { useRouter } from 'next/navigation';
import { Stack, MagicWand, MagnifyingGlass, Acorn, Star, Heart } from '@phosphor-icons/react';

interface ElementSummary { role: string; count: number; }
interface TemplatePayload { style?: string; styleEn?: string; genre?: string; pacingTone?: string; references?: unknown[]; lockedCharacters?: unknown[]; voiceOverrides?: Record<string, string>; previewUrl?: string; previewVideoUrl?: string; }
interface Template {
  defaults?: VersionDefaults;
  id: string; title: string; style: string; genre?: string; pacingTone?: string;
  shotCount: number; quality: number; elements: ElementSummary[]; tags: string[];
  useCount: number; payload?: TemplatePayload | null;
  ratingAvg: number; ratingCount: number;
}

const ROLE_LABEL: Record<string, string> = { character: '角色', style: '画风', scene: '场景', prop: '道具', motion: '运镜', voice: '配音' };
const qColor = (q: number) => (q >= 80 ? 'text-emerald-400 border-emerald-400/30' : q >= 60 ? 'text-amber-400 border-amber-400/30' : 'text-rose-400 border-rose-400/30');

export default function TemplatesMarketPage() {
  const uiText = useWorkbenchText();
  const router = useRouter();
  const { user } = useAuth();
  const [selected, select] = useState<string>();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  const [view, setView] = useState<'all' | 'mine' | 'favorites'>('all');
  const favOnly = view === 'favorites';
  const latest = useRef(0);
  const transfer = useRef(0);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const chooseTemplate = (id?: string) => {
    transfer.current++;
    select(id);
  };
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (query: string) => {
    const seq = ++latest.current;
    transfer.current++;
    setLoading(true); setError(''); setActionError(''); setSaving(false);
    try {
      const params = new URLSearchParams();
      if (query) params.set('q', query);
      if (view === 'favorites') params.set('fav', '1');
      if (view === 'mine') params.set('mine', '1');
      const token = localStorage.getItem('qfmj-token');
      const res = await fetch(`/api/templates${params.toString() ? `?${params}` : ''}`, {
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
      const body = await res.json();
      if (seq !== latest.current) return;
      if (!res.ok) throw Error();
      setTemplates(body.templates || []); setFavoriteIds(new Set<string>(body.favoriteIds || []));
    } catch {
      if (seq === latest.current) setError('模板加载失败，请检查登录状态并重试。');
    } finally { if (seq === latest.current) setLoading(false); }
  }, [view, user?.id]);

  useEffect(() => {
    setQ(''); select(undefined); load('');
    return () => { latest.current++; transfer.current++; };
  }, [load]);

  async function updateCard(t: Template, stars?: number) {
    if (saving) return;
    const on = !favoriteIds.has(t.id);
    const action = stars === undefined ? 'favorite' : 'rate';
    const seq = latest.current;
    setSaving(true); setActionError('');
    try {
      const token = localStorage.getItem('qfmj-token');
      const res = await fetch('/api/templates/' + encodeURIComponent(t.id) + '/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: JSON.stringify(stars === undefined ? { on } : { rating: stars }),
      });
      const body = await res.json();
      if (seq !== latest.current) return;
      if (!res.ok || !body.ok) throw Error();
      if (stars !== undefined) {
        setTemplates(ts => ts.map(x => x.id === t.id ? { ...x, ratingAvg: body.avg, ratingCount: body.count } : x));
        return;
      }
      if (body.favorited !== on) throw Error();
      setFavoriteIds(ids => {
        const next = new Set(ids);
        if (on) next.add(t.id); else next.delete(t.id);
        return next;
      });
      if (favOnly && !on) {
        if (selected === t.id) chooseTemplate();
        setTemplates(ts => ts.filter(x => x.id !== t.id));
      }
    } catch {
      if (seq === latest.current) setActionError((stars === undefined ? '收藏' : '评分') + '未确认，请刷新后重试。');
    } finally {
      if (seq === latest.current) setSaving(false);
    }
  }

  const startFromTemplate = async (idToUse: string, fields: TemplateInputs) => {
    if (!user) throw new Error('请登录后使用模板。');
    const attempt = ++transfer.current;
    const token = localStorage.getItem('qfmj-token');
    const res = await fetch(`/api/templates/${encodeURIComponent(idToUse)}/use`, {
      method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {},
    });
    // A delayed use response must not reopen a closed draft or replace a newer handoff.
    if (attempt !== transfer.current) return;
    if (!res.ok) throw new Error('模板不可用，请刷新并重新选择。');
    const id = stageTemplate(user.id, fields);
    router.push('/dashboard/create?templateDraft=' + id);
  };

  return (
    <div className="max-w-6xl mx-auto px-0 sm:px-6 py-4 sm:py-8">
      <div className="flex items-center gap-2 mb-1">
        <Stack className="w-6 h-6 text-white/80" />
        <h1 className="text-xl font-semibold text-white/90">{uiText("模板市场")}</h1>
      </div>
      <p className="text-sm text-white/45 mb-5">{uiText("选择画风并填写本次创意、单镜时长与画幅。确认后在创作页继续编辑。")}</p>

      <div className="flex items-center gap-2 flex-wrap mb-5 max-w-xl">
        <div className="flex items-center gap-2 flex-1 min-w-[135px] rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
          <MagnifyingGlass className="w-4 h-4 text-white/40" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') load(q); }}
            placeholder={uiText("搜画风 / 类型 / 标签…")}
            className="bg-transparent outline-none text-sm text-white/80 min-w-0 flex-1 placeholder:text-white/30"
          />
        </div>
        <button onClick={() => load(q)} className="cinema-btn !px-3 !py-2 !text-xs">{uiText("搜索")}</button>
        <button
          aria-pressed={favOnly} onClick={() => setView(favOnly ? 'all' : 'favorites')}
          className={`cinema-btn !px-3 !py-2 !text-xs inline-flex items-center gap-1 ${favOnly ? '!text-rose-300 !border-rose-400/40' : ''}`}
        >
          <Heart weight={favOnly ? 'fill' : 'regular'} className="w-3.5 h-3.5" /> {uiText("只看收藏")}
        </button>
        {user && <button aria-pressed={view === 'mine'} onClick={() => setView(view === 'mine' ? 'all' : 'mine')}
          className="cinema-btn !px-3 !py-2 !text-xs aria-pressed:!text-amber-300">{uiText("我发布的")}</button>}
      </div>

      {actionError && <p role="alert" className="mb-3 text-sm text-amber-200">{actionError}</p>}
      {loading ? (
        <div className="text-white/60 text-sm py-12 text-center">{uiText("加载中…")}</div>
      ) : error ? <p role="alert">{error}<button className="underline" onClick={() => load(q)}>{uiText("重试")}</button></p>
        : templates.length === 0 ? (
        <div className="flex flex-col items-center gap-2 text-white/60 text-sm py-16">
          <Acorn className="w-8 h-8 text-white/20" />
          {uiText("还没有模板。可从项目的「技术监看」选择「存为模板」，检查公开范围后匿名发布。")}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {templates.map((t) => (
            <div key={t.id} className="rounded-xl border border-white/10 bg-white/[0.03] p-4 flex flex-col gap-3 hover:border-white/20 transition-colors">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-white/90 truncate">{t.title}</div>
                  {t.defaults && <p className="text-xs text-amber-200">v{t.defaults.version} · {t.id.slice(-6)}</p>}
                  <div className="text-[11px] text-white/45 mt-0.5">{t.style || '—'}{t.genre ? ` · ${t.genre}` : ''} · {t.shotCount} {uiText("镜")}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className={`text-[11px] px-2 py-0.5 rounded-full border ${qColor(t.quality)}`}>{uiText("质量")} {t.quality}</span>
                  <button disabled={saving} onClick={() => updateCard(t)} aria-label={uiText("收藏")} aria-pressed={favoriteIds.has(t.id)} className="text-white/40 hover:text-rose-300 transition-colors">
                    <Heart weight={favoriteIds.has(t.id) ? 'fill' : 'regular'} className={`w-4 h-4 ${favoriteIds.has(t.id) ? 'text-rose-400' : ''}`} />
                  </button>
                </div>
              </div>

              {t.elements.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {t.elements.map((e) => (
                    <span key={e.role} className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-white/55">
                      {ROLE_LABEL[e.role] || e.role} ×{e.count}
                    </span>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap gap-1">
                {t.tags.slice(0, 4).map((tag) => (
                  <span key={tag} className="text-[10px] text-white/60">#{tag}</span>
                ))}
              </div>

              {/* 评分:点星打分,显示均分 + 评分数 */}
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((s) => (
                  <button key={s} disabled={saving} onClick={() => updateCard(t, s)} aria-label={uiText("评 {n} 星").replace("{n}", String(s))} className="text-amber-400/80 hover:text-amber-300 transition-colors">
                    <Star weight={s <= Math.round(t.ratingAvg) ? 'fill' : 'regular'} className="w-3.5 h-3.5" />
                  </button>
                ))}
                <span className="text-[10px] text-white/60 ml-1">{t.ratingCount > 0 ? `${t.ratingAvg} (${t.ratingCount})` : uiText("暂无评分")}</span>
              </div>

              <div className="flex items-center justify-between mt-auto pt-1">
                <span className="text-[11px] text-white/60">{uiText("已被起片")} {t.useCount} {uiText("次")}</span>
                <button aria-expanded={selected === t.id} onClick={() => chooseTemplate(selected === t.id ? undefined : t.id)} className="cinema-btn cinema-btn-primary !px-3 !py-1.5 !text-[11px] inline-flex items-center gap-1">
                  <MagicWand className="w-3.5 h-3.5" /> {selected === t.id ? '收起参数' : t.defaults ? '对比并起片' : '用此模板起片'}
                </button>
              </div>
              {selected === t.id && <TemplateInputsForm key={user?.id || 'guest'}
                style={t.payload?.styleEn || t.payload?.style || t.style} revision={t.defaults && { id: t.id, ...t.defaults }}
                useVersion={startFromTemplate} apply={fields => startFromTemplate(t.id, fields)}/>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
