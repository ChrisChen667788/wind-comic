'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

/**
 * components/project/distribution-panel (v9.1.2) — 分发 / 变现 tab.
 *
 * 平台多选 chips → 一键生成分发包 → 每平台卡片 (标题候选/标签/钩子/简介/建议, 行内复制)
 * + 复制全部 / 导出 .txt。落 project_assets type='distribution' (POST /api/projects/[id]/distribution)。
 */

import { useEffect, useState } from 'react';
import { Megaphone, Copy, Check, DownloadSimple, CircleNotch as Loader2, Sparkle, PaperPlaneTilt, LinkSimple } from '@phosphor-icons/react';
import {
  PLATFORM_SPECS, distributionPackToText,
  type PlatformId, type DistributionPack, type PlatformPack,
} from '@/lib/distribution';

const DEFAULT_PLATFORMS: PlatformId[] = ['douyin', 'xiaohongshu', 'shipinhao'];

/** 与 lib/publish-preflight 的 PreflightResult 对齐(前端只读展示,不重算判定) */
interface PreflightRow { platform: string; label: string; pass: boolean; issues: string[]; warnings: string[] }

// v12.3.1 发布动作结果(per platform)
type PublishResult = { kind: 'ok' | 'plan' | 'blocked' | 'err'; msg: string; shareUrl?: string; externalUrl?: string };

export function DistributionPanel({ projectId }: { projectId: string }) {
  const uiText = useWorkbenchText();
  const [selected, setSelected] = useState<PlatformId[]>(DEFAULT_PLATFORMS);
  const [pack, setPack] = useState<DistributionPack | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [copiedKey, setCopiedKey] = useState('');
  const [publishing, setPublishing] = useState<PlatformId | null>(null);
  const [pubResults, setPubResults] = useState<Record<string, PublishResult>>({});
  // v12.3.3 定时发布 + YouTube 真上传
  // v12.340:发布预检。端点 GET /publish-preflight 从 v12.3.x 就在,**前端零消费方** ——
  // 于是「这条片子在抖音会不会因为时长/画幅被拒」只有发出去撞墙才知道。
  const [preflight, setPreflight] = useState<PreflightRow[] | null>(null);
  const [preflightNote, setPreflightNote] = useState('');
  const [scheduleAt, setScheduleAt] = useState('');   // datetime-local 字符串(空 = 立即)
  // v12.355:开场钩子创意。端点 hook-ideas 从 v12.86 就在,**前端零引用** ——
  // 它产出 5 条经公式约束 + 合规净化 + 长度校验的开场文案,正好喂 recompose 的
  // hookVariants 做 A/B。放在分发面板:钩子是「投出去能不能被划走」的第一决定因素。
  const [hooks, setHooks] = useState<string[]>([]);
  const [hooksBusy, setHooksBusy] = useState(false);
  const [hooksErr, setHooksErr] = useState('');

  // v12.353:改画幅。端点 /reframe 从 v12.16 就在,**前端零引用** ——
  // 而竖屏短剧要投 B站/YouTube 就得有横屏版,这正是分发面板最缺的一环。
  const [reframing, setReframing] = useState<'' | '16:9' | '9:16'>('');
  const [reframeMode, setReframeMode] = useState<'blur-pad' | 'crop'>('blur-pad');
  const [reframeNote, setReframeNote] = useState('');
  const [reframeUrl, setReframeUrl] = useState('');

  const [ytReal, setYtReal] = useState(false);        // 勾选 = 真上传到 YouTube(需已配 token)

  useEffect(() => {
    let alive = true;
    fetch(`/api/projects/${projectId}/distribution`)
      .then((r) => r.json()).then((j) => { if (alive && j?.pack?.platforms) setPack(j.pack); })
      .catch(() => {});
    return () => { alive = false; };
  }, [projectId]);

  // 预检是只读的、也不花钱,进面板就拉;失败不打断发布流程,只是不显示徽章。
  useEffect(() => {
    if (!projectId) return;
    const token = typeof window !== 'undefined' ? localStorage.getItem('qfmj-token') : '';
    fetch(`/api/projects/${projectId}/publish-preflight`, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined)
      .then(async (r) => {
        if (r.ok) return r.json();
        const j = await r.json().catch(() => ({}));
        // 404「还没有成片」/422「不是本地产物」都是**正常状态**,不是错误 —— 如实说,别报红
        throw new Error(j?.message || `预检不可用 (${r.status})`);
      })
      .then((j) => setPreflight(Array.isArray(j?.platforms) ? j.platforms : null))   // 端点返回 { ok, meta, platforms }
      .catch((e) => setPreflightNote(e instanceof Error ? e.message : '预检不可用'));
  }, [projectId]);

  function toggle(p: PlatformId) {
    setSelected((prev) => prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]);
  }

  async function generate() {
    if (selected.length === 0) { setErr(uiText("至少选一个平台")); return; }
    setLoading(true); setErr('');
    try {
      const r = await fetch(`/api/projects/${projectId}/distribution`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platforms: selected }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(j?.error || `生成失败 (${r.status})`); }
      else { setPack(j.pack); }
    } catch (e: any) { setErr(e?.message || uiText("网络错误")); }
    finally { setLoading(false); }
  }

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 1500);
    } catch { /* ignore */ }
  }

  // v12.3.1+12.3.3 发布:打包 + 硬质量门禁 + 计费 gate + 落记录 + 分享链接;
  // 可定时(scheduleAt)/可真上传(YouTube 已配 token → 真传,其余诚实降级为手动)。
  async function publish(platform: PlatformId) {
    // v12.340:预检已明确判定不通过时,先拦一道 —— 不阻止你坚持发(平台规则会变、
    // 预检也可能保守),但不能让人在毫不知情的情况下撞墙。
    const pf = preflight?.find((r) => r.platform === platform);
    if (pf && !pf.pass) {
      const ok = window.confirm(`预检未通过(${pf.label}):\n${pf.issues.join('\n')}\n\n仍要发布吗?`);
      if (!ok) return;
    }
    setPublishing(platform);
    setPubResults((r) => ({ ...r, [platform]: { kind: 'ok', msg: '发布中…' } }));
    try {
      const body: any = { platform };
      if (scheduleAt) {
        const iso = new Date(scheduleAt).toISOString();
        if (new Date(iso).getTime() > Date.now()) body.scheduledAt = iso;
      }
      if (platform === 'youtube_shorts' && ytReal) { body.upload = true; body.confirmUpload = true; }
      const token = typeof window !== 'undefined' ? localStorage.getItem('qfmj-token') : '';
      const r = await fetch(`/api/projects/${projectId}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => ({}));
      let res: PublishResult;
      if (r.status === 402) res = { kind: 'plan', msg: '发布需 creator 档及以上,去升级' };
      else if (r.status === 422) res = { kind: 'blocked', msg: '质量门禁未通过(block),先修复最弱镜' };
      else if (r.status === 401) res = { kind: 'err', msg: '请先登录' };
      else if (!r.ok) res = { kind: 'err', msg: j?.error || `发布失败 (${r.status})` };
      else if (j?.status === 'scheduled') res = { kind: 'ok', msg: `已排定定时发布 · ${new Date(j?.scheduled?.scheduledAt).toLocaleString()}` };
      else if (j?.status === 'published') res = { kind: 'ok', msg: '已真上传到 YouTube(默认私有,去后台改公开)', shareUrl: j?.shareUrl, externalUrl: j?.record?.externalUrl };
      else if (j?.upload?.status === 'manual') res = { kind: 'ok', msg: `已打包 · ${j.upload.message}`, shareUrl: j?.shareUrl };
      else res = { kind: 'ok', msg: '已打包 + 生成分享链接(可下载素材手动上传)', shareUrl: j?.shareUrl };
      setPubResults((rr) => ({ ...rr, [platform]: res }));
    } catch (e: any) {
      setPubResults((rr) => ({ ...rr, [platform]: { kind: 'err', msg: e?.message || '网络错误' } }));
    } finally { setPublishing(null); }
  }

  function exportTxt() {
    if (!pack) return;
    const blob = new Blob([distributionPackToText(pack)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `分发包-${projectId.slice(0, 8)}.txt`;
    a.click(); URL.revokeObjectURL(url);
  }

  async function loadHooks() {
    setHooksBusy(true); setHooksErr(''); setHooks([]);
    try {
      const res = await fetch(`/api/projects/${projectId}/hook-ideas`, { method: 'POST' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j?.ok) {
        // 「项目缺 plan/script」「LLM 输出无合规 hook」都是可执行提示,原样转达
        setHooksErr(j?.message || `生成失败(HTTP ${res.status})`);
        return;
      }
      const list = (j.hooks || []).map((h: unknown) =>
        typeof h === 'string' ? h : String((h as { title?: string })?.title || ''),
      ).filter(Boolean);
      if (!list.length) { setHooksErr('返回为空 —— 换个角度重试或手写'); return; }
      setHooks(list);
    } catch (e) {
      setHooksErr(e instanceof Error ? e.message : '生成失败');
    } finally {
      setHooksBusy(false);
    }
  }

  async function doReframe(aspect: '16:9' | '9:16') {
    setReframing(aspect); setReframeNote(''); setReframeUrl('');
    try {
      const res = await fetch(`/api/projects/${projectId}/reframe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aspect, mode: reframeMode }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j?.ok) {
        // 「已是该比例」「未找到成片」都是可执行提示,原样转达
        setReframeNote(j?.error || `重构图失败(HTTP ${res.status})`);
        return;
      }
      setReframeUrl(j.videoUrl || '');
      setReframeNote(`已生成 ${j.aspect} 版(${j.width}×${j.height} · ${j.mode === 'crop' ? '裁切填满' : '模糊填边'})`);
    } catch (e) {
      setReframeNote(e instanceof Error ? e.message : '重构图失败');
    } finally {
      setReframing('');
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {/* 平台选择 + 生成 */}
      <div className="cinema-card !p-4">
        <div className="cinema-eyebrow mb-3 flex items-center gap-1.5"><Megaphone size={13} className="text-[var(--cinema-amber)]" /> {uiText("多平台分发 · DISTRIBUTION")}</div>
        <div className="flex flex-wrap gap-2 mb-3">
          {PLATFORM_SPECS.map((s) => {
            const on = selected.includes(s.id);
            return (
              <button key={s.id} onClick={() => toggle(s.id)}
                className={`px-3 py-1.5 rounded-full border text-[12px] transition ${on ? 'border-[var(--cinema-amber)] bg-[var(--cinema-amber-glow)] text-[var(--cinema-amber)]' : 'border-[var(--cinema-border)] opacity-70 hover:opacity-100'}`}>
                {s.label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <button onClick={generate} disabled={loading || selected.length === 0}
            className="cinema-btn-primary !text-[12px] disabled:opacity-50">
            {loading ? <Loader2 size={13} className="animate-spin" /> : <Sparkle size={13} />} {pack ? uiText("重新生成") : uiText("一键生成分发包")}
          </button>
          {pack && (
            <button onClick={exportTxt} className="cinema-btn-ghost !text-[12px]"><DownloadSimple size={13} /> {uiText("导出 .txt")}</button>
          )}
          {pack?.degraded && <span className="cinema-mono text-[10px] text-[var(--secondary)]">{uiText("LLM 输出已尽力解析 (部分降级)")}</span>}
        </div>
        {pack && (
          <div className="mt-3 flex flex-wrap items-center gap-3 pt-2 border-t border-[var(--cinema-border)]">
            <label className="cinema-mono text-[10px] opacity-70 flex items-center gap-1.5">
              {uiText("定时发布(可选)")}
              <input type="datetime-local" value={scheduleAt} onChange={(e) => setScheduleAt(e.target.value)}
                className="bg-transparent border border-[var(--cinema-border)] rounded px-1.5 py-0.5 text-[11px]" />
            </label>
            {scheduleAt && <button onClick={() => setScheduleAt('')} className="cinema-mono text-[10px] opacity-50 hover:opacity-100 underline">{uiText("清除(改立即)")}</button>}
            <label className="cinema-mono text-[10px] opacity-70 flex items-center gap-1.5">
              <input type="checkbox" checked={ytReal} onChange={(e) => setYtReal(e.target.checked)} />
              {uiText("真上传到 YouTube(需已配 token,会公开到你频道)")}
            </label>
          </div>
        )}
        {err && <p className="cinema-mono text-[11px] mt-2 text-[var(--secondary)]">{err}</p>}
      </div>

      {/* 每平台卡片 */}
      {pack && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {pack.platforms.map((p) => (
            <PlatformCard key={p.platform} p={p} copiedKey={copiedKey} onCopy={copy}
              onPublish={() => publish(p.platform)} publishing={publishing === p.platform} result={pubResults[p.platform]}
              pf={preflight?.find((r) => r.platform === p.platform)} />
          ))}
        </div>
      )}

      {!pack && !loading && (
        <div className="cinema-card !p-6 text-center cinema-mono text-[11px] opacity-50">
          {uiText("选好平台 → 一键生成。基于本片剧本/钩子, 为每个平台产出标题候选 · 标签 · 封面钩子 · 简介 · 发布建议。")}
        </div>
      )}

      {/* v12.355:开场钩子 —— 决定观众划不划走的前 3 秒 */}
      <div className="cinema-card !p-4">
        <div className="flex items-center justify-between mb-2 gap-2">
          <span className="cinema-eyebrow flex items-center gap-1.5">
            <Megaphone size={13} className="text-[var(--cinema-amber)]" /> {uiText("开场钩子 · 前 3 秒")}
          </span>
          <button
            onClick={loadHooks}
            disabled={hooksBusy}
            data-testid="hook-ideas"
            className="cinema-btn-ghost !text-[11px] disabled:opacity-50"
          >
            {hooksBusy ? uiText("生成中…") : hooks.length ? uiText("换一批") : uiText("生成 5 条")}
          </button>
        </div>
        <p className="cinema-mono text-[10px] opacity-50 mb-2 leading-relaxed">
          {uiText("基于本片剧本产出开场文案,可直接作 A/B 变体投放对比。")}
        </p>
        {hooksErr && <p role="alert" className="cinema-mono text-[10px] text-red-400">{hooksErr}</p>}
        {hooks.length > 0 && (
          <ul className="flex flex-col gap-1.5" data-testid="hook-list">
            {hooks.map((h, i) => (
              <li key={i} className="flex items-start gap-2 cinema-mono text-[11px] leading-relaxed">
                <span className="opacity-40 shrink-0 tabular-nums">{i + 1}.</span>
                <span className="flex-1">{h}</span>
                <button
                  onClick={() => copy(h, `hook-${i}`)}
                  className="shrink-0 text-[10px] opacity-60 hover:opacity-100 underline"
                >
                  {copiedKey === `hook-${i}` ? uiText("已复制") : uiText("复制")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* v12.353:改画幅 —— 一次成片,两个平台都能投 */}
      <div className="cinema-card !p-4">
        <div className="cinema-eyebrow mb-2 flex items-center gap-1.5">
          <Megaphone size={13} className="text-[var(--cinema-amber)]" /> {uiText("改画幅 · 一片两投")}
        </div>
        <p className="cinema-mono text-[10px] opacity-50 mb-3 leading-relaxed">
          {uiText("直接把已合成的成片重构图,**不重新生成每一镜** —— 竖屏短剧一键出横屏版投 B站/YouTube,反之亦然。")}
        </p>
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <button
            onClick={() => doReframe('16:9')}
            disabled={!!reframing}
            data-testid="reframe-169"
            className="cinema-btn-ghost !text-[11px] disabled:opacity-50"
          >
            {reframing === '16:9' ? uiText("生成中…") : uiText("导出 16:9 横屏版")}
          </button>
          <button
            onClick={() => doReframe('9:16')}
            disabled={!!reframing}
            data-testid="reframe-916"
            className="cinema-btn-ghost !text-[11px] disabled:opacity-50"
          >
            {reframing === '9:16' ? uiText("生成中…") : uiText("导出 9:16 竖屏版")}
          </button>
          <label className="cinema-mono text-[10px] opacity-70 flex items-center gap-1.5 ml-1">
            <select
              value={reframeMode}
              onChange={(e) => setReframeMode(e.target.value as 'blur-pad' | 'crop')}
              disabled={!!reframing}
              data-testid="reframe-mode"
              className="bg-black/30 border border-white/10 rounded px-1.5 py-0.5 text-[10px]"
            >
              <option value="blur-pad">{uiText("模糊填边(画面完整)")}</option>
              <option value="crop">{uiText("裁切填满(会切掉边缘)")}</option>
            </select>
          </label>
        </div>
        {reframeNote && (
          <div role="status" className="cinema-mono text-[10px] opacity-75 flex flex-wrap items-center gap-2">
            {reframeNote}
            {reframeUrl && (
              <a href={reframeUrl} target="_blank" rel="noreferrer" className="underline inline-flex items-center gap-0.5">
                <LinkSimple size={10} /> {uiText("查看")}
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function PlatformCard({ p, copiedKey, onCopy, onPublish, publishing, result, pf }: {
  p: PlatformPack; copiedKey: string; onCopy: (t: string, k: string) => void;
  onPublish: () => void; publishing: boolean; result?: PublishResult;
  /** v12.340:本平台的预检结论(父层已按 platform 取好,子组件不再自己找) */
  pf?: PreflightRow;
}) {
  const uiText = useWorkbenchText();
  const Row = ({ k, label, value }: { k: string; label: string; value: string }) => (
    <div className="flex items-start gap-2 py-1.5 border-b border-[var(--cinema-border)] last:border-0">
      <span className="cinema-mono text-[9px] opacity-50 w-10 shrink-0 pt-0.5">{label}</span>
      <span className="text-[12px] flex-1 leading-relaxed">{value}</span>
      <button onClick={() => onCopy(value, k)} className="opacity-50 hover:opacity-100 shrink-0" title={uiText("复制")}>
        {copiedKey === k ? <Check size={12} className="text-[var(--cinema-green)]" /> : <Copy size={12} />}
      </button>
    </div>
  );
  return (
    <div className="cinema-card !p-4">
      <div className="cinema-eyebrow mb-2 flex items-center gap-2">
        {p.label}
        {/* v12.340:预检徽章 —— 发之前就知道会不会被平台拒 */}
        {(() => {
          if (!pf) return null;
          return (
            <span
              data-testid={`preflight-${p.platform}`}
              className={`px-1.5 py-0.5 rounded text-[10px] ${pf.pass
                ? 'bg-[var(--cinema-green)]/15 text-[var(--cinema-green)]'
                : 'bg-[var(--cinema-red)]/15 text-[var(--cinema-red)]'}`}
              title={[...pf.issues, ...pf.warnings].join('\n') || uiText("预检通过")}
            >
              {pf.pass ? (pf.warnings.length ? `预检通过 · ${pf.warnings.length} 条建议` : uiText("预检通过")) : `预检未过 · ${pf.issues.length} 项`}
            </span>
          );
        })()}
      </div>
      {/* 未通过时把原因摊开写 —— 徽章上的 title 悬停才看得到,阻断项不该藏在悬停里 */}
      {(() => {
        if (!pf || pf.pass || !pf.issues.length) return null;
        return (
          <ul className="mb-2 text-[11px] text-[var(--cinema-red)] leading-relaxed list-disc pl-4">
            {pf.issues.map((it: string, i: number) => <li key={i}>{it}</li>)}
          </ul>
        );
      })()}
      <Row k={`${p.platform}-title`} label={uiText("标题")} value={p.titles[0] || ''} />
      {p.titles.slice(1).map((t, i) => <Row key={i} k={`${p.platform}-t${i}`} label={uiText("备选")} value={t} />)}
      {p.tags.length > 0 && <Row k={`${p.platform}-tags`} label={uiText("标签")} value={p.tags.map((t) => '#' + t).join(' ')} />}
      {p.hook && <Row k={`${p.platform}-hook`} label={uiText("钩子")} value={p.hook} />}
      {p.description && <Row k={`${p.platform}-desc`} label={uiText("简介")} value={p.description} />}
      {p.tips && <Row k={`${p.platform}-tips`} label={uiText("建议")} value={p.tips} />}
      {/* v12.3.1 发布动作:打包 + 硬门禁 + 分享链接(诚实标注非真上传) */}
      <div className="mt-3 pt-2 border-t border-[var(--cinema-border)] flex items-center gap-2">
        <button onClick={onPublish} disabled={publishing} data-testid={`publish-${p.platform}`}
          className="cinema-btn-primary !text-[11px] disabled:opacity-50">
          {publishing ? <Loader2 size={12} className="animate-spin" /> : <PaperPlaneTilt size={12} />} {uiText("发布 / 打包")}
        </button>
        {result && (
          <span className={`cinema-mono text-[10px] flex items-center gap-1 ${result.kind === 'ok' ? 'text-[var(--cinema-green)]' : result.kind === 'plan' ? 'text-[var(--cinema-amber)]' : 'text-[var(--secondary)]'}`}>
            {result.msg}
            {result.shareUrl && <a href={result.shareUrl} target="_blank" rel="noreferrer" className="underline inline-flex items-center gap-0.5"><LinkSimple size={10} /> {uiText("分享页")}</a>}
            {result.externalUrl && <a href={result.externalUrl} target="_blank" rel="noreferrer" className="underline inline-flex items-center gap-0.5"><LinkSimple size={10} /> {uiText("平台链接")}</a>}
          </span>
        )}
      </div>

    </div>
  );
}
