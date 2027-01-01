'use client';

import { useWorkbenchLocale, useWorkbenchText } from '@/hooks/use-workbench-text';
import { studioLabels } from '@/lib/studio-labels';

/**
 * CharacterLockSection (v2.12 Phase 1)
 *
 * 创作工坊前置的"角色锁脸"区块 —— 让用户在创建项目前就能上传 1-3 个
 * 主要角色的脸照,确保全片这些角色长相统一。
 *
 * 单卡片字段:
 *   - 名称 (text)             — 例如"李长安"
 *   - 定位 (preset)           — 主角 / 对手 / 配角 / 客串 — 决定 cw
 *   - 头像 (file or URL)      — 本地上传 OR 直接贴外链
 *
 * Phase 1 行为说明:
 *   仅持久化数据;编排器只把 lockedCharacters[0] 拿去当全片 cameoFaceUrl
 *   (兜底现有单角色锁脸链路)。Phase 2 会做 per-shot 角色路由,根据
 *   Writer 标的角色名匹配对应的 cref。
 */

import { useEffect, useRef, useState } from 'react';
import { Upload, Link as LinkIcon, X, CircleNotch as Loader2, UserCircle as UserCircle2, Sparkle as Sparkles } from '@phosphor-icons/react';
import { useToast } from '@/components/ui/toast-provider';
import type { CharacterTraits } from '@/lib/character-traits';
import { canAddReference, purposeLabels, purposeOrder, referencePlan, standardSlots, type RefRole } from '@/lib/reference-purpose';
import { MediaThumb } from '@/components/ui/media-thumb';

export interface LockedCharacter {
  /** 角色名 — 必填(空字符串视为该槽位未启用) */
  name: string;
  /** 定位标签 — 决定 cw */
  role: 'lead' | 'antagonist' | 'supporting' | 'cameo';
  /** Midjourney --cw 值, 由 role 推导 */
  cw: number;
  /** persistAsset 后的稳定 URL */
  imageUrl: string;
  /**
   * v2.12 Sprint A.2: 上传脸后自动调 /api/character-traits/from-face 反向抽到的 6-8 维档案。
   * confident=false 时前端给提示让用户检查;数据透传给 create-stream → orchestrator,
   * 编排器拼 prompt 时把这些维度合进 Character Bible,提升角色识别度与一致性。
   */
  traits?: CharacterTraits;
  /**
   * v12.447:多角度参考图(正面图之外的侧面/背面/3-4 等)。
   * 多图参考引擎(可灵 Elements 每角色 1+3、MiniMax H3 共 9 张 —— H3 只能按量付费)靠它稳住**转头/转身后的同一张脸**——
   * 只有一张正面图时,跨镜一转身就容易漂。装配层(lib/elements-registry)早就会读这个字段。
   */
  refs?: Array<{ role: RefRole; url: string }>;
}

/** 普通角度图的上限，专用参考可各选一张 */
export const MAX_ANGLE_REFS = standardSlots;
const ANGLE_LABELS = { ...purposeLabels, side: '侧面', three_quarter: '3/4 侧', detail: '细节', frontal:'正面', primary:'主图' } as const;
function angleLabel(role: unknown) {
  return typeof role === 'string' && Object.hasOwn(ANGLE_LABELS, role)
    ? ANGLE_LABELS[role as RefRole]
    : ANGLE_LABELS.detail;
}


interface Props {
  value: LockedCharacter[];
  onChange: (next: LockedCharacter[]) => void;
}

const MAX_SLOTS = 3;

const ROLE_PRESETS: Array<{
  id: LockedCharacter['role'];
  label: string;
  cw: number;
  hint: string;
}> = [
  { id: 'lead',        label: '主角',  cw: 125, hint: '锁脸最强,出现在大多数镜头' },
  { id: 'antagonist',  label: '对手',  cw: 125, hint: '与主角对位的关键角色' },
  { id: 'supporting',  label: '配角',  cw: 100, hint: '次要角色,出现频率中等' },
  { id: 'cameo',       label: '客串',  cw:  80, hint: '只在 1-2 个镜头里出现' },
];

const DEFAULT_SLOT: LockedCharacter = { name: '', role: 'lead', cw: 125, imageUrl: '' };

/**
 * v12.147(Agent Memory 深化):从角色库挑的角色填进第一个空槽(name 和 imageUrl 都空才算空)。
 * 无空槽 → null(调用方提示先清一个)。纯函数便于单测。
 */
export function fillFirstEmptySlot(
  slots: LockedCharacter[],
  pick: { name: string; imageUrl: string; traits?: CharacterTraits },
): { next: LockedCharacter[]; idx: number } | null {
  const idx = slots.findIndex((s) => !s.name.trim() && !s.imageUrl);
  if (idx === -1) return null;
  const next = [...slots];
  next[idx] = { ...next[idx], refs:undefined, name: pick.name, imageUrl: pick.imageUrl, traits: pick.traits };
  return { next, idx };
}

export function CharacterLockSection({ value, onChange }: Props) {
  const uiText = useWorkbenchText();
  const studioText = studioLabels(useWorkbenchLocale());
  // 始终内部维持 3 个槽位;onChange 时过滤掉空的(name 或 imageUrl 缺失)
  const [slots, setSlots] = useState<LockedCharacter[]>(() => {
    const padded = [...value];
    while (padded.length < MAX_SLOTS) padded.push({ ...DEFAULT_SLOT });
    return padded.slice(0, MAX_SLOTS);
  });

  // 当外部 value 变化时同步(例如 reset 后)
  useEffect(() => {
    const padded = [...value];
    while (padded.length < MAX_SLOTS) padded.push({ ...DEFAULT_SLOT });
    setSlots(padded.slice(0, MAX_SLOTS));
  }, [value.length]); // 只看长度避免循环

  const updateSlot = (idx: number, patch: Partial<LockedCharacter>) => {
    // v12.453:先算好再分别落地。原来把 onChange(父组件的 setState)写在 setSlots 的更新函数**里面** ——
    // React 可能在渲染期调用更新函数(StrictMode 下还会调两次),于是报「渲染中更新别的组件」,
    // 且父组件可能被通知两次。更新函数必须是纯的。
    const next = [...slots];
    next[idx] = { ...next[idx], ...patch };
    // role 变了 → cw 跟着变(除非用户已手动覆盖,Phase 1 不暴露手动 cw)
    if (patch.role) {
      const preset = ROLE_PRESETS.find(p => p.id === patch.role);
      if (preset) next[idx].cw = preset.cw;
    }
    setSlots(next);
    onChange(next.filter(s => s.name.trim() && s.imageUrl));
  };

  const clearSlot = (idx: number) => {
    updateSlot(idx, { name: '', imageUrl: '', refs: undefined, traits: undefined });
  };

  // v12.147:从角色库带出(global_assets 跨项目记忆)—— 首次展开才拉取,零成本默认收起
  const [libOpen, setLibOpen] = useState(false);
  const [libAssets, setLibAssets] = useState<Array<{ id: string; name: string; thumbnail: string; metadata?: any }> | null>(null);
  const [libHint, setLibHint] = useState('');
  const toggleLibrary = async () => {
    const opening = !libOpen;
    setLibOpen(opening);
    if (!opening || libAssets !== null) return;
    try {
      const res = await fetch('/api/global-assets?type=character&limit=12');
      const data = await res.json();
      setLibAssets(Array.isArray(data.assets) ? data.assets.filter((a: any) => a.thumbnail) : []);
    } catch { setLibAssets([]); }
  };
  const pickFromLibrary = (a: { id: string; name: string; thumbnail: string; metadata?: any }) => {
    const filled = fillFirstEmptySlot(slots, { name: a.name, imageUrl: a.thumbnail, traits: a.metadata?.traits });
    if (!filled) { setLibHint(studioText('3 个槽位已满,先清空一个再带出')); return; }
    setLibHint('');
    setSlots(filled.next);
    onChange(filled.next.filter(s => s.name.trim() && s.imageUrl));
  };

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between">
        <div className="flex items-center gap-2">
          <UserCircle2 className="w-3.5 h-3.5 text-[#E8C547] cinema-page:text-[var(--cinema-amber)]" />
          {/* 同时兼容旧/新主题: cinema-page 内显示 mono eyebrow, 否则显示原 h3 */}
          <span className="cinema-eyebrow tracking-widest hidden [.cinema-page_&]:inline">{uiText("CAMEO LOCK · 角色锁脸")}</span>
          <h3 className="text-sm font-semibold [.cinema-page_&]:hidden">
            {uiText("角色锁脸")} <span className="text-xs text-gray-400">{uiText("(可选 · 最多 3 人)")}</span>
          </h3>
        </div>
        <span className="text-[11px] text-gray-400 [.cinema-page_&]:cinema-mono [.cinema-page_&]:tracking-wider">
          <span className="[.cinema-page_&]:hidden">{uiText("🔒 上传后,该角色在全片所有镜头里脸都会锁定")}</span>
          <span className="hidden [.cinema-page_&]:inline">{uiText("UP TO 3 · 全片锁脸")}</span>
        </span>
      </div>
      {/* v12.147:跨项目角色记忆 —— 一键把历史项目的角色带进锁脸槽 */}
      <div>
        <button
          type="button"
          onClick={toggleLibrary}
          className="text-[11px] text-cyan-300/80 hover:text-cyan-200 transition-colors cinema-mono"
          data-testid="char-library-toggle"
        >
          {uiText("📚 从角色库带出")}{libOpen ? ' ▲' : ' ▼'}
        </button>
        {libOpen && (
          <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
            {libAssets === null ? (
              <span className="text-[10px] text-gray-500">{uiText("加载角色库…")}</span>
            ) : libAssets.length === 0 ? (
              <span className="text-[10px] text-gray-500">{uiText("角色库还是空的 —— 在「角色工坊」里保存角色,或完片后手动入库,下次这里一键带出")}</span>
            ) : (
              libAssets.map((a) => (
                <button key={a.id} type="button" onClick={() => pickFromLibrary(a)} title={studioText('带出「{0}」', a.name)} className="shrink-0 text-center group">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {/* v12.432:缩略图挂了**不能把整个选项藏掉**。
                      原来 onError 隐藏的是 closest('button') —— 角色直接从「从角色库带出」
                      里消失,用户选不到、也不知道为什么。实测本机 46 个有立绘的角色里
                      41 个会这样消失(底层文件被那次定时清理删了),用户看到的是一个
                      只有 5 个人的角色库。图没了不等于角色没了 —— 名字还在,照样能选。 */}
                  <MediaThumb
                    src={a.thumbnail}
                    alt={a.name}
                    className="w-12 h-12 rounded-lg object-cover border border-white/10 group-hover:border-cyan-400/60 transition-colors"
                    note={studioText('缩略图失效')}
                  />
                  <div className="text-[9px] text-gray-400 mt-0.5 max-w-12 truncate">{a.name}</div>
                </button>
              ))
            )}
          </div>
        )}
        {libHint && <div className="text-[10px] text-amber-400/80 mt-1">{libHint}</div>}
      </div>
      {/* v12.453:按**可用宽度**排,不按视口断点 —— 这个栅格在窄列里只有 320px 宽,
          而 md:grid-cols-3 看的是视口(≥768 就三列),于是每个槽位被压到 99px:
          角色名输入框只剩 18px,整排控件溢出到卡片外、点不到。每格最少 200px,放不下就换行。 */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
        {slots.map((slot, idx) => (
          <CharacterCard
            key={idx}
            slotLabel={String.fromCharCode(65 + idx) /* A / B / C */}
            slot={slot}
            onUpdate={patch => updateSlot(idx, patch)}
            onClear={() => clearSlot(idx)}
          />
        ))}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────

interface CardProps {
  slotLabel: string;
  slot: LockedCharacter;
  onUpdate: (patch: Partial<LockedCharacter>) => void;
  onClear: () => void;
}

function CharacterCard({ slotLabel, slot, onUpdate, onClear }: CardProps) {
  const uiText = useWorkbenchText();
  const studioText = studioLabels(useWorkbenchLocale());
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  // v12.447:角度图上传
  const angleInputRef = useRef<HTMLInputElement | null>(null);
  const [angleRole, setAngleRole] = useState<RefRole>('side');
  const refs=slot.refs || [];
  const availableRoles=(Object.keys(ANGLE_LABELS) as RefRole[]).filter(k=>k!=='primary' && k!=='frontal' && canAddReference(refs,k));
  const uploadRole=(availableRoles.includes(angleRole)?angleRole:availableRoles[0]) as RefRole;
  const preview=referencePlan(slot.imageUrl,refs,1);

  /** 角度图走与正脸同一个上传路由(已做落盘持久化);不抽 traits —— 档案以正面图为准 */
  async function onPickAngle(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!uploadRole || !canAddReference(refs,uploadRole)) { showToast({ title: '请先移除一张参考图', type: 'error' }); return; }
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/upload/character-face', { method: 'POST', body: form });
      const body = await res.json();
      if (!res.ok) { showToast({ title: body.error || uiText("上传失败"), type: 'error' }); return; }
      if (body.url === slot.imageUrl || (slot.refs || []).some((r) => r.url === body.url)) {
        showToast({ title: uiText("这张图已经在了"), type: 'error' });
        return;
      }
      onUpdate({ refs: [...(slot.refs || []), { role: uploadRole, url: body.url }] });
    } catch (err) {
      showToast({ title: err instanceof Error ? err.message : uiText("上传失败"), type: 'error' });
    } finally {
      setBusy(false);
    }
  }
  const [extracting, setExtracting] = useState(false);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const { showToast } = useToast();

  // v2.12 Sprint A.3: Bible 跨项目复用查询(debounced)
  const [bibleHit, setBibleHit] = useState<{
    bible: {
      role: LockedCharacter['role'];
      cw: number;
      imageUrl: string;
      traits?: CharacterTraits | null;
      sampleFaces?: string[];
    };
    usedInProjectsCount: number;
  } | null>(null);
  const [bibleDismissed, setBibleDismissed] = useState(false);
  // v12.2.3 跨集复用:精确名未命中时,展示库里「相似角色」(向量/文本检索)
  const [similarHits, setSimilarHits] = useState<Array<{
    id: string; name: string; score: number;
    bible?: { imageUrl: string; role: LockedCharacter['role']; sampleFaces?: string[]; hasDna?: boolean };
  }>>([]);

  useEffect(() => {
    // 已经有头像或者用户已经 dismiss 过 → 不再 lookup
    if (slot.imageUrl || bibleDismissed) {
      setBibleHit(null);
      setSimilarHits([]);
      return;
    }
    const trimmed = slot.name.trim();
    if (trimmed.length < 2) {
      setBibleHit(null);
      setSimilarHits([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/characters/bible/${encodeURIComponent(trimmed)}`, {
          signal: ctrl.signal,
        });
        const json = res.ok ? await res.json() : null;
        if (json && json.found) {
          setBibleHit({ bible: json.bible, usedInProjectsCount: json.usedInProjectsCount });
          setSimilarHits([]);
          return;
        }
        setBibleHit(null);
        // v12.2.3 无精确命中 → 找相似(向量优先,无 key 退文本兜底);只取带头像的角色
        const sim = await fetch(`/api/global-assets/similar?q=${encodeURIComponent(trimmed)}&type=character&k=3`, { signal: ctrl.signal });
        if (sim.ok) {
          const sj = await sim.json();
          const hits = (Array.isArray(sj.results) ? sj.results : []).filter((r: any) => r?.bible?.imageUrl && r.name !== trimmed);
          setSimilarHits(hits);
        } else {
          setSimilarHits([]);
        }
      } catch { /* abort/network — silent */ }
    }, 600);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [slot.name, slot.imageUrl, bibleDismissed]);

  const reuseSimilar = (hit: { name: string; bible?: { imageUrl: string; role: LockedCharacter['role'] } }) => {
    if (!hit.bible?.imageUrl) return;
    onUpdate({ role: hit.bible.role || 'supporting', cw: hit.bible.role === 'lead' ? 125 : 100, imageUrl: hit.bible.imageUrl });
    setSimilarHits([]);
    showToast({ title: studioText('已复用库里相似角色「{0}」的形象', hit.name), type: 'success' });
  };

  const reuseBible = () => {
    if (!bibleHit) return;
    onUpdate({
      role: bibleHit.bible.role,
      cw: bibleHit.bible.cw,
      imageUrl: bibleHit.bible.imageUrl,
      traits: bibleHit.bible.traits ?? undefined,
    });
    setBibleHit(null);
    showToast({ title: studioText('已复用「{0}」的历史档案', slot.name), type: 'success' });
  };

  /**
   * v2.12 Sprint A.2: 上传成功后 fire-and-forget 调 GPT-4o Vision,
   * 反向抽 6-8 维档案,展示成 chips。失败静默(不打断主流程,只是没 chips)。
   */
  const extractTraits = async (imageUrl: string) => {
    setExtracting(true);
    try {
      const res = await fetch('/api/character-traits/from-face', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl, defaultName: slot.name || undefined }),
      });
      if (res.ok) {
        const traits: CharacterTraits = await res.json();
        onUpdate({ traits });
        if (traits.confident === false) {
          showToast({ title: uiText("自动识别置信度低,可手动调整"), type: 'info' });
        }
      }
    } catch {
      /* 静默 — 即使 vision 挂了用户仍然能继续创作,只是没自动 6 维档案 */
    } finally {
      setExtracting(false);
    }
  };

  const handleFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      showToast({ title: uiText("只能上传图片"), type: 'error' });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showToast({ title: uiText("图片太大(上限 10MB)"), type: 'error' });
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/upload/character-face', { method: 'POST', body: form });
      const body = await res.json();
      if (!res.ok) {
        showToast({ title: body.error || uiText("上传失败"), type: 'error' });
        return;
      }
      onUpdate({ imageUrl: body.url });
      extractTraits(body.url);
    } catch (e) {
      showToast({ title: e instanceof Error ? e.message : uiText("上传失败"), type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleUrl = async () => {
    const trimmed = urlDraft.trim();
    if (!trimmed) return;
    if (!/^https?:\/\//i.test(trimmed)) {
      showToast({ title: studioText('URL 必须以 http:// 或 https:// 开头'), type: 'error' });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/upload/character-face', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageUrl: trimmed }),
      });
      const body = await res.json();
      if (!res.ok) {
        showToast({ title: body.error || uiText("URL 抓取失败"), type: 'error' });
        return;
      }
      onUpdate({ imageUrl: body.url });
      setShowUrlInput(false);
      setUrlDraft('');
      extractTraits(body.url);
    } catch (e) {
      showToast({ title: e instanceof Error ? e.message : uiText("URL 抓取失败"), type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const hasImage = !!slot.imageUrl;

  return (
    <div className={`relative rounded-2xl border p-3 transition ${
      hasImage
        ? 'border-[#E8C547]/35 bg-[#E8C547]/5'
        : 'border-dashed border-white/15 bg-white/[0.02]'
    }`}>
      {/* 槽位徽章 */}
      <div className="absolute -top-2 -left-2 w-6 h-6 rounded-full bg-[#E8C547] text-black text-[11px] font-bold flex items-center justify-center shadow">
        {slotLabel}
      </div>

      {/* v2.12 Sprint A.3: 历史 Bible 命中提示 */}
      {bibleHit && !hasImage && (
        <div className="mb-2 px-2 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center gap-2 text-[10.5px]">
          <img loading="lazy" decoding="async" 
            src={bibleHit.bible.imageUrl}
            alt=""
            className="w-7 h-7 rounded-md object-cover flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="text-emerald-200 font-semibold truncate">
              {uiText("📚 已找到「")}{slot.name.trim()}」
            </div>
            <div className="text-emerald-200/60 text-[9.5px]">
              {bibleHit.usedInProjectsCount} {uiText("个历史项目用过")}
            </div>
          </div>
          <button
            type="button"
            onClick={reuseBible}
            className="px-2 py-0.5 rounded bg-emerald-500/25 hover:bg-emerald-500/40 text-emerald-100 text-[10px] font-medium flex-shrink-0"
          >
            {uiText("一键复用")}
          </button>
          <button
            type="button"
            onClick={() => setBibleDismissed(true)}
            className="p-0.5 rounded hover:bg-white/10 text-white/40 hover:text-white flex-shrink-0"
            aria-label="dismiss"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* v12.2.3: 精确名未命中 → 库里相似角色推荐(防重复建 + 跨集漂移) */}
      {!bibleHit && !hasImage && similarHits.length > 0 && (
        <div className="mb-2 px-2 py-1.5 rounded-lg bg-sky-500/10 border border-sky-500/30 text-[10.5px]" data-testid="similar-character-rec">
          <div className="flex items-center justify-between mb-1">
            <span className="text-sky-200/80 text-[9.5px]">{uiText("🔁 你库里有相似角色,复用可保跨集一致")}</span>
            <button type="button" onClick={() => setSimilarHits([])} className="p-0.5 rounded hover:bg-white/10 text-white/40 hover:text-white" aria-label="dismiss similar"><X className="w-3 h-3" /></button>
          </div>
          <div className="flex flex-col gap-1">
            {similarHits.map((hit) => (
              <div key={hit.id} className="flex items-center gap-2">
                <img loading="lazy" decoding="async" src={hit.bible!.imageUrl} alt="" className="w-7 h-7 rounded-md object-cover flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-sky-100 font-medium truncate">{hit.name}</div>
                  <div className="text-sky-200/50 text-[9px]">{uiText("相似度")} {Math.round(hit.score * 100)}%{hit.bible!.hasDna ? ' ' + uiText("· 带 DNA") : ''}</div>
                </div>
                <button
                  type="button"
                  onClick={() => reuseSimilar(hit)}
                  className="px-2 py-0.5 rounded bg-sky-500/25 hover:bg-sky-500/40 text-sky-100 text-[10px] font-medium flex-shrink-0"
                >
                  {uiText("复用形象")}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 图片预览 / 上传区 */}
      <div className="flex items-start gap-3">
        <div
          onClick={() => !busy && !hasImage && inputRef.current?.click()}
          className={`relative w-16 h-16 rounded-xl flex-shrink-0 overflow-hidden ${
            !hasImage ? 'cursor-pointer hover:bg-white/10 bg-white/5' : ''
          } flex items-center justify-center`}
        >
          {busy ? (
            <Loader2 className="w-5 h-5 animate-spin text-gray-400" />
          ) : hasImage ? (
            <img loading="lazy" decoding="async" src={slot.imageUrl} alt={slot.name || studioText('角色 {0}', slotLabel)} className="w-full h-full object-contain bg-black" />
          ) : (
            <Upload className="w-5 h-5 text-gray-400" />
          )}
        </div>
        <div className="flex-1 min-w-0 space-y-2">
          <input
            type="text"
            value={slot.name}
            onChange={e => onUpdate({ name: e.target.value })}
            placeholder={uiText("角色名(例如 李长安)")}
            aria-label={uiText("角色名")}
            className="w-full px-2 py-1.5 text-xs bg-black/30 border border-white/10 rounded-md focus:outline-none focus:border-[#E8C547]/50"
          />
          <select
            value={slot.role}
            onChange={e => onUpdate({ role: e.target.value as LockedCharacter['role'] })}
            aria-label={uiText("角色定位")}
            className="w-full px-2 py-1.5 text-xs bg-black/30 border border-white/10 rounded-md focus:outline-none focus:border-[#E8C547]/50"
          >
            {ROLE_PRESETS.map(p => (
              <option key={p.id} value={p.id} title={studioText(p.hint)}>
                {studioText(p.label)} · cw={p.cw}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* v12.447:角度图 —— 只有正面图时,角色一转身就容易漂;多图参考引擎靠这些稳住同一张脸 */}
      {slot.imageUrl && (
        <div className="mt-2" data-angle-refs={slot.name || 'slot'}>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs text-gray-300">参考图用途</span>
            {(slot.refs || []).map((r, i) => (
              <span key={r.url} className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-white/10 text-[10px]">
                <select aria-label={`第 ${i+1} 张参考图用途`} value={r.role} disabled={busy}
                  className="min-w-0 rounded bg-zinc-800 px-1 py-1 text-xs"
                  onChange={e=>onUpdate({refs:refs.map((x,j)=>j===i?{...x,role:e.target.value as RefRole}:x)})}>
                  {Object.entries(ANGLE_LABELS).map(([key,label])=><option key={key} value={key}
                    disabled={((key==='primary'||key==='frontal')&&r.role!==key)||!canAddReference(refs.filter((_,j)=>j!==i),key)}>{label}</option>)}
                </select>
                <button type="button" aria-label={studioText('移除第 {0} 张角度图', i + 1)}
                  onClick={() => onUpdate({ refs: (slot.refs || []).filter((x) => x.url !== r.url) })}
                  className="opacity-60 hover:opacity-100">×</button>
              </span>
            ))}
            {availableRoles.length > 0 && (
              <>
                <select
                  aria-label={uiText("角度图类型")} value={uploadRole} disabled={busy}
                  onChange={(e) => setAngleRole(e.target.value as RefRole)}
                  className="max-w-full min-w-0 px-1 py-1 text-xs bg-zinc-800 border border-white/10 rounded"
                >
                  {availableRoles.map(key=><option key={key} value={key}>{ANGLE_LABELS[key]}</option>)}
                </select>
                <button type="button" data-add-angle onClick={() => angleInputRef.current?.click()} disabled={busy}
                  className="px-1.5 py-0.5 text-[10px] rounded border border-white/10 hover:border-[#E8C547]/50 disabled:opacity-50">
                  {uiText("+ 传图")}
                </button>
                <input ref={angleInputRef} type="file" accept="image/*" className="hidden"
                  aria-label={uiText("上传角度图")} onChange={onPickAngle} />
              </>
            )}
          </div>
          <div className="mt-2 space-y-1 text-xs leading-5 text-gray-400">
            <p>单图模型只选正面脸部图，用来保持人物身份。{preview.omitted.length>0 &&
              <>不发送{preview.omitted.map(r=>angleLabel(r.role)).join('、')}。</>}</p>
            {preview.omitted.length>0 && <p>多图候选顺序 · 正面脸部 → {preview.omitted.map(r=>angleLabel(r.role)).join(' → ')}。实际数量由模型和镜头决定。</p>}
            <p>一般可加 {MAX_ANGLE_REFS} 张。{purposeOrder.map(k=>purposeLabels[k]).join('、')}各一张时可加满 4 张。</p>
          </div>
        </div>
      )}

      {/* 操作行 */}
      <div className="mt-3 flex items-center gap-1.5">
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={e => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
            if (inputRef.current) inputRef.current.value = '';
          }}
        />
        {!hasImage && (
          <>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={busy}
              className="flex-1 px-2 py-1 text-[11px] rounded bg-white/5 hover:bg-white/10 disabled:opacity-40 inline-flex items-center justify-center gap-1"
            >
              <Upload className="w-3 h-3" />
              {uiText("上传文件")}
            </button>
            <button
              type="button"
              onClick={() => setShowUrlInput(v => !v)}
              disabled={busy}
              className="flex-1 px-2 py-1 text-[11px] rounded bg-white/5 hover:bg-white/10 disabled:opacity-40 inline-flex items-center justify-center gap-1"
            >
              <LinkIcon className="w-3 h-3" />
              {uiText("用 URL")}
            </button>
          </>
        )}
        {hasImage && (
          <button
            type="button"
            onClick={onClear}
            disabled={busy}
            className="px-2 py-1 text-[11px] rounded bg-red-500/10 hover:bg-red-500/20 text-red-400 disabled:opacity-40 inline-flex items-center justify-center gap-1"
          >
            <X className="w-3 h-3" />
            {uiText("清除")}
          </button>
        )}
      </div>

      {showUrlInput && !hasImage && (
        <div className="mt-2 flex gap-1">
          <input
            type="url"
            value={urlDraft}
            onChange={e => setUrlDraft(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') handleUrl(); }}
            placeholder="https://..."
            className="flex-1 px-2 py-1 text-[11px] bg-black/30 border border-white/10 rounded focus:outline-none focus:border-[#E8C547]/50"
          />
          <button
            type="button"
            onClick={handleUrl}
            disabled={busy || !urlDraft.trim()}
            className="px-2 py-1 text-[11px] rounded bg-[#E8C547]/15 text-[#E8C547] hover:bg-[#E8C547]/25 disabled:opacity-40"
          >
            {uiText("抓取")}
          </button>
        </div>
      )}

      {/* v2.12 Sprint A.2: 自动抽到的 6 维档案 chips */}
      {hasImage && (extracting || slot.traits) && (
        <TraitChips traits={slot.traits} extracting={extracting} />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────
// TraitChips — 反向抽取出的 6-8 维档案 chips
// ─────────────────────────────────────────────────────────────────────

function TraitChips({
  traits,
  extracting,
}: {
  traits?: CharacterTraits;
  extracting: boolean;
}) {
  const uiText = useWorkbenchText();
  const studioText = studioLabels(useWorkbenchLocale());
  if (extracting) {
    return (
      <div className="mt-2.5 pt-2 border-t border-white/8 flex items-center gap-1.5 text-[10.5px] text-violet-300/80">
        <Sparkles className="w-3 h-3 animate-pulse" />
        <span>{uiText("AI 正在从这张脸抽取角色档案...")}</span>
      </div>
    );
  }

  if (!traits) return null;

  // Localize known labels only. Preserve the extracted traits as written.
  const genderText = traits.gender === 'male' ? '男' : traits.gender === 'female' ? '女' : null;
  const chips: Array<{ label: string; full?: string }> = [];
  if (genderText) chips.push({ label: studioText(genderText) });
  if (traits.ageGroup && traits.ageGroup !== '未明示') chips.push({ label: traits.ageGroup });
  if (traits.skinTone && traits.skinTone !== '未明示') chips.push({ label: traits.skinTone });
  if (traits.appearance && traits.appearance !== '未明示') {
    chips.push({ label: traits.appearance.length > 8 ? traits.appearance.slice(0, 8) + '…' : traits.appearance, full: traits.appearance });
  }
  if (traits.costume && traits.costume !== '未明示') {
    chips.push({ label: traits.costume.length > 8 ? traits.costume.slice(0, 8) + '…' : traits.costume, full: traits.costume });
  }
  if (traits.personality && traits.personality !== '未明示') {
    chips.push({ label: traits.personality.length > 8 ? traits.personality.slice(0, 8) + '…' : traits.personality, full: traits.personality });
  }

  if (chips.length === 0) return null;

  return (
    <div className="mt-2.5 pt-2 border-t border-white/8">
      <div className="flex items-center gap-1 text-[9.5px] uppercase tracking-widest text-violet-300/70 mb-1.5">
        <Sparkles className="w-2.5 h-2.5" />
        <span>{uiText("AI 抽取档案")}</span>
        {traits.confident === false && (
          <span className="ml-1 px-1 rounded bg-amber-500/15 text-amber-300 normal-case tracking-normal text-[9px]">{uiText("置信度低")}</span>
        )}
      </div>
      <div className="flex flex-wrap gap-1">
        {chips.map((c, i) => (
          <span
            key={i}
            title={c.full}
            className="px-1.5 py-0.5 rounded bg-violet-500/10 text-violet-200/85 text-[10.5px] border border-violet-500/20"
          >
            {c.label}
          </span>
        ))}
      </div>
    </div>
  );
}
