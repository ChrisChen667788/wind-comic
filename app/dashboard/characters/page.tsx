'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '@/hooks/use-focus-trap';
import { Users, Plus, X, Clipboard, Check, Tag, Eye, Trash as Trash2, MagnifyingGlass as Search, MagicWand as Wand2, CircleNotch as Loader2, Sparkle as Sparkles } from '@phosphor-icons/react';
import { MediaThumb } from '@/components/ui/media-thumb';
import { loadList } from '@/lib/load-list';
import { LoadErrorState } from '@/components/ui/load-error-state';
import { CharacterMatches } from '@/components/characters/CharacterMatches';
import type { CharacterMatch } from '@/lib/character-matches';
import { CharacterEditions } from '@/components/characters/CharacterEditions';
import { latestEdition, type Editions } from '@/lib/character-editions';
import { getToken } from '@/lib/auth';
import { countText } from '@/lib/metric-display';

interface CharacterItem {
  id: string;
  userId: string;
  aliases?: string[];
  name: string;
  description: string;
  appearance: string;
  visualTags: string[];
  imageUrls: string[];
  styleKeywords: string;
  usageCount: number;
  createdAt: string;
  updatedAt: string;
}

// v6.0.2 角色档案 (与 lib/character-studio CharacterProfile 对应, UI 只读子集)
interface CharacterProfileView {
  name: string;
  bio: string;
  voiceId: string;
  voiceLabel: string;
  voiceMatched: boolean;
  identityBlock: string;
  turnaround: Array<{ id: string; label: string; prompt: string; imageUrl?: string }>;
}

// ─── Save Character Modal ────────────────────────────────────────────────────

function SaveCharacterModal({
  onClose,
  onSaved,
  onExisting,
}: {
  onClose: () => void;
  onSaved: (character: CharacterItem) => void;
  onExisting: (id:string)=>boolean;
}) {
  const uiText = useWorkbenchText();
  const [name, setName] = useState('');
  const [aliasText,setAliasText]=useState('');
  const aliases=aliasText.split(/[,，、\n]/u).map(x=>x.trim()).filter(Boolean);
  const [checked,setChecked]=useState<{key:string;matches:CharacterMatch[]}|null>(null);
  const [independent,setIndependent]=useState(false);
  const [description, setDescription] = useState('');
  const [appearance, setAppearance] = useState('');
  const [styleKeywords, setStyleKeywords] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [visualTags, setVisualTags] = useState<string[]>([]);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // Sprint A.2: 反向抽取状态
  const [autoFilling, setAutoFilling] = useState(false);
  const [autoFillMsg, setAutoFillMsg] = useState<string>('');
  const [autoFilledFlag, setAutoFilledFlag] = useState(false);

  /**
   * Sprint A.2 · 用第一张参考图反向抽取 6-8 维角色档案, 自动填表。
   * 用户可在抽取结果上继续微调, 不强行覆盖已编辑字段。
   */
  const handleAutoFillFromFace = async () => {
    if (imageUrls.length === 0) {
      setAutoFillMsg('请先加一张参考图再点自动识别');
      setTimeout(() => setAutoFillMsg(''), 4000);
      return;
    }
    setAutoFilling(true);
    setAutoFillMsg('');
    try {
      const res = await fetch('/api/character-traits/from-face', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageUrl: imageUrls[0],
          defaultName: name.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAutoFillMsg(data?.error || `识别失败 (${res.status})`);
        setTimeout(() => setAutoFillMsg(''), 5000);
        return;
      }
      // 应用结果: 仅覆盖空字段, 用户已经填的不动 (避免吞掉已经手工写的内容)
      if (!name.trim() && data.name) setName(data.name);
      // description / appearance: 拼装 traits 的可读文本
      const descParts: string[] = [];
      const genderLabel = data.gender === 'male' ? '男' : data.gender === 'female' ? '女' : '';
      const ageLabel = data.ageGroup && data.ageGroup !== '未明示' ? data.ageGroup : '';
      if (genderLabel || ageLabel) descParts.push(`${ageLabel}${genderLabel}`.trim() || (genderLabel || ageLabel));
      if (data.build && data.build !== '未明示') descParts.push(data.build);
      if (data.skinTone && data.skinTone !== '未明示') descParts.push(`${data.skinTone}肤色`);
      if (data.personality && data.personality !== '未明示') descParts.push(`气质: ${data.personality}`);
      const newDescription = descParts.join(' · ');

      const appearanceParts: string[] = [];
      if (data.appearance && data.appearance !== '未明示') appearanceParts.push(data.appearance);
      if (data.costume && data.costume !== '未明示') appearanceParts.push(`着装: ${data.costume}`);
      if (data.signature && data.signature !== '未明示') appearanceParts.push(`记号: ${data.signature}`);
      const newAppearance = appearanceParts.join(' · ');

      if (!description.trim() && newDescription) setDescription(newDescription);
      if (!appearance.trim() && newAppearance) setAppearance(newAppearance);
      // 自动加 2 个性格 tag, 已有的不重复
      if (data.personality && data.personality !== '未明示') {
        const newTags = data.personality.split(/[\s,，;；]+/).filter((t: string) => t && !visualTags.includes(t)).slice(0, 2);
        if (newTags.length) setVisualTags([...visualTags, ...newTags]);
      }
      setAutoFilledFlag(true);
      setAutoFillMsg(
        data.confident
          ? `✓ 已识别 (高置信度), 已填到空字段, 已填字段不会覆盖`
          : `⚠️ 已识别 (低置信度, 多字段未明示), 建议手工补全`,
      );
      setTimeout(() => setAutoFillMsg(''), 8000);
    } catch (e: any) {
      setAutoFillMsg(e?.message || '网络异常');
      setTimeout(() => setAutoFillMsg(''), 5000);
    } finally {
      setAutoFilling(false);
    }
  };

  // 滚动锁(Escape 由 useFocusTrap 统一处理)
  useEffect(() => {
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, []);

  // v10.3.6 a11y: Escape + 焦点陷阱 + 焦点归还
  const dialogRef = useFocusTrap<HTMLDivElement>(true, onClose);

  const addTag = () => {
    const t = tagInput.trim();
    if (t && !visualTags.includes(t)) {
      setVisualTags([...visualTags, t]);
    }
    setTagInput('');
  };

  const removeTag = (tag: string) => {
    setVisualTags(visualTags.filter((t) => t !== tag));
  };

  const addImageUrl = () => {
    const url = imageUrlInput.trim();
    if (url && !imageUrls.includes(url)) {
      setImageUrls([...imageUrls, url]);
    }
    setImageUrlInput('');
  };

  const removeImageUrl = (url: string) => {
    setImageUrls(imageUrls.filter((u) => u !== url));
  };

  const matchKey=JSON.stringify({name:name.trim(),aliases,images:imageUrls});
  const needsReview=checked?.key===matchKey && checked.matches.length>0;
  const notice=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    setIndependent(false);
    setChecked(null);
  },[matchKey]);
  const handleSave = async () => {
    if (!name.trim()) {
      setError(uiText("请填写角色名称"));
      return;
    }
    if (saving || autoFilling) return;
    if (aliases.length>12 || aliases.some(x=>x.length>80)) {
      setError('最多填写 12 个别名，每个最多 80 个字符。');return;
    }
    setSaving(true);
    setError('');
    const token=getToken();
    const headers:Record<string,string>={'Content-Type':'application/json'};
    if (token) headers.Authorization='Bearer '+token;
    try {
      if (!independent || !needsReview) {
        const preview=await fetch('/api/characters/matches',{method:'POST',headers,body:matchKey});
        const body=await preview.json();
        if(!preview.ok||!Array.isArray(body.matches)) throw Error(body.message||'无法核对相近角色，请重试。');
        if(body.matches.length){
          setChecked({key:matchKey,matches:body.matches});
          requestAnimationFrame(()=>notice.current?.scrollIntoView({block:'nearest'}));
          return;
        }
      }
      const res = await fetch('/api/characters', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: name.trim(),
          aliases,
          description: description.trim(),
          appearance: appearance.trim(),
          styleKeywords: styleKeywords.trim(),
          visualTags,
          imageUrls,
        }),
      });
      if (!res.ok) {
        const msg = await res.json().catch(() => ({}));
        throw new Error(msg.message || '保存失败');
      }
      const character = await res.json();
      onSaved(character);
      onClose();
    } catch (e: any) {
      setError(e.message || uiText("保存失败"));
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 flex items-center justify-center"
      style={{ zIndex: 99999 }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div aria-hidden="true" className="absolute inset-0 bg-black/80 backdrop-blur-md" onClick={onClose} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={uiText("保存角色")}
        tabIndex={-1}
        className="relative w-full max-w-lg mx-4 rounded-2xl border border-[var(--border)] overflow-hidden flex flex-col outline-none"
        style={{ background: 'rgba(18,18,20,0.98)', maxHeight: '90vh' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-[var(--border)]">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-amber-400" />
            <h3 className="text-base font-semibold text-white">{uiText("保存角色")}</h3>
          </div>
          <button
            onClick={onClose}
            className="text-[var(--muted)] hover:text-white transition-colors p-1 rounded-lg hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div inert={saving} className="overflow-y-auto px-6 py-5 flex flex-col gap-4">
          {/* Name */}
          <div>
            <label className="block text-xs text-[var(--muted)] mb-1.5 font-medium">
              {uiText("角色名称")} <span className="text-rose-400">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={uiText("例：青枫侠客")}
              className="w-full bg-white/5 border border-[var(--border)] rounded-xl px-3 py-2 text-sm text-white placeholder-[var(--muted)] outline-none focus:border-amber-500/50 transition-colors"
            />
          </div>

          <label className="block text-xs text-[var(--muted)]">
            {uiText("别名（选填，用逗号分隔）")}
            <input value={aliasText} onChange={e=>setAliasText(e.target.value)} placeholder={uiText("小宁，宁姐")} className="mt-1.5 block w-full rounded-xl border border-[var(--border)] bg-white/5 px-3 py-2 text-sm text-white"/>
          </label>

          {/* Description */}
          <div>
            <label className="block text-xs text-[var(--muted)] mb-1.5 font-medium">{uiText("角色描述")}</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={uiText("角色背景、性格、故事等...")}
              rows={3}
              className="w-full bg-white/5 border border-[var(--border)] rounded-xl px-3 py-2 text-sm text-white placeholder-[var(--muted)] outline-none focus:border-amber-500/50 transition-colors resize-none"
            />
          </div>

          {/* Appearance */}
          <div>
            <label className="block text-xs text-[var(--muted)] mb-1.5 font-medium">{uiText("外貌描述")}</label>
            <textarea
              value={appearance}
              onChange={(e) => setAppearance(e.target.value)}
              placeholder={uiText("头发颜色、服饰、体型、面部特征...")}
              rows={3}
              className="w-full bg-white/5 border border-[var(--border)] rounded-xl px-3 py-2 text-sm text-white placeholder-[var(--muted)] outline-none focus:border-amber-500/50 transition-colors resize-none"
            />
          </div>

          {/* Style Keywords */}
          <div>
            <label className="block text-xs text-[var(--muted)] mb-1.5 font-medium">{uiText("风格关键词")}</label>
            <input
              type="text"
              value={styleKeywords}
              onChange={(e) => setStyleKeywords(e.target.value)}
              placeholder={uiText("例：古风、赛博朋克、水墨、写实")}
              className="w-full bg-white/5 border border-[var(--border)] rounded-xl px-3 py-2 text-sm text-white placeholder-[var(--muted)] outline-none focus:border-amber-500/50 transition-colors"
            />
          </div>

          {/* Visual Tags */}
          <div>
            <label className="block text-xs text-[var(--muted)] mb-1.5 font-medium">{uiText("视觉标签")}</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addTag())}
                placeholder={uiText("输入标签后按 Enter")}
                className="flex-1 bg-white/5 border border-[var(--border)] rounded-xl px-3 py-2 text-sm text-white placeholder-[var(--muted)] outline-none focus:border-amber-500/50 transition-colors"
              />
              <button
                onClick={addTag}
                className="px-3 py-2 rounded-xl bg-white/10 text-xs text-[var(--muted)] hover:bg-white/20 hover:text-white transition-all"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
            {visualTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {visualTags.map((tag) => (
                  <span
                    key={tag}
                    className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 text-[11px] border border-amber-500/20"
                  >
                    {tag}
                    <button onClick={() => removeTag(tag)} className="hover:text-white transition-colors">
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Image URLs */}
          <div>
            <label className="block text-xs text-[var(--muted)] mb-1.5 font-medium">{uiText("参考图片 URL")}</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={imageUrlInput}
                onChange={(e) => setImageUrlInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addImageUrl())}
                placeholder={uiText("粘贴图片链接后按 Enter")}
                className="flex-1 bg-white/5 border border-[var(--border)] rounded-xl px-3 py-2 text-sm text-white placeholder-[var(--muted)] outline-none focus:border-amber-500/50 transition-colors"
              />
              <button
                onClick={addImageUrl}
                className="px-3 py-2 rounded-xl bg-white/10 text-xs text-[var(--muted)] hover:bg-white/20 hover:text-white transition-all"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
            {imageUrls.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-2">
                {imageUrls.map((url) => (
                  <div key={url} className="relative w-16 h-16 rounded-lg overflow-hidden border border-[var(--border)] group">
                    <MediaThumb src={url} alt="" className="w-full h-full object-cover" note={uiText("预览不可用")} />
                    <button
                      onClick={() => removeImageUrl(url)}
                      className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center"
                    >
                      <X className="w-3.5 h-3.5 text-white" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {/* Sprint A.2 · 一键 LLM Vision 反向抽取 6 维档案 */}
            {imageUrls.length > 0 && (
              <div className="mt-2.5 flex items-center gap-2 flex-wrap">
                <button
                  onClick={handleAutoFillFromFace}
                  disabled={autoFilling}
                  className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 text-[11.5px] border transition-colors ${
                    autoFilledFlag
                      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-200'
                      : 'bg-violet-500/15 border-violet-500/30 text-violet-200 hover:bg-violet-500/25'
                  } ${autoFilling ? 'opacity-50 cursor-not-allowed' : ''}`}
                  title={uiText("用 GPT-4o Vision 从第一张参考图自动识别角色档案 (性别/年龄/肤色/体型/外观/服饰/气质)")}
                >
                  {autoFilling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : autoFilledFlag ? <Check className="w-3.5 h-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
                  {autoFilling ? uiText("识别中...") : autoFilledFlag ? uiText("已识别 (再点重做)") : uiText("从图自动识别 6 维档案")}
                </button>
                <span className="text-[10.5px] text-[var(--muted)]">{uiText("仅会填到空字段, 不覆盖你已经写的")}</span>
              </div>
            )}
            {autoFillMsg && (
              <p className="mt-2 text-[11px] text-violet-200/85 px-1 leading-relaxed">{autoFillMsg}</p>
            )}
          </div>

          {needsReview && <div ref={notice} className="space-y-2">
            <CharacterMatches matches={checked.matches} show={(id)=>{
              if (window.confirm('打开已有角色将退出本次新建，未保存的内容会丢弃。确认打开吗？') && !onExisting(id))
                setError('角色库有变化，请刷新后重新核对。');
            }}/>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={independent} onChange={e=>setIndependent(e.target.checked)}/>
              {uiText("已核对，是独立角色")}
            </label>
          </div>}
          {error && (
            <p className="text-xs text-rose-400 px-1">{error}</p>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-3 px-6 py-4 border-t border-[var(--border)]">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm text-[var(--muted)] hover:text-white hover:bg-white/10 transition-all"
          >
            {uiText("取消")}
          </button>
          <button
            onClick={handleSave}
            disabled={saving||autoFilling||(needsReview&&!independent)}
            className="px-5 py-2 rounded-xl text-sm font-medium bg-amber-500/20 text-amber-300 border border-amber-500/30 hover:bg-amber-500/30 hover:text-amber-200 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? '处理中…' : needsReview ? '另存新角色' : uiText("保存角色")}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Character Detail Modal ──────────────────────────────────────────────────

function CharacterDetailModal({
  character: base,
  onAppearance,
  onClose,
}: {
  character: CharacterItem;
  onAppearance: (text: string) => void;
  onClose: () => void;
}) {
  const uiText = useWorkbenchText();
  const [editions,setEditions] = useState<Editions>();
  const visualGeneration = useRef(0);
  const character = editions ? { ...base, appearance: latestEdition(editions,'appearance').value } : base;
  const costume = editions && latestEdition(editions,'costume').value;
  const tone = editions && latestEdition(editions,'tone').value;
  function authHeaders(): Record<string,string> {
    const token=getToken();
    return token ? {Authorization:'Bearer '+token} : {};
  }
  const [copied, setCopied] = useState(false);
  // v6.0.2 角色档案 (多视角设定图 / 小传 / 绑定音色) — 接 /api/characters/[id]/studio
  const [profile, setProfile] = useState<CharacterProfileView | null>(null);
  const [genMode, setGenMode] = useState<null | 'profile' | 'images'>(null);
  const [profileErr, setProfileErr] = useState('');

  // 滚动锁(Escape 由 useFocusTrap 统一处理)
  useEffect(() => {
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, []);

  // v10.3.6 a11y: Escape + 焦点陷阱 + 焦点归还
  const dialogRef = useFocusTrap<HTMLDivElement>(true, onClose);

  // 打开详情时载入已落库的档案 (有就显示)
  useEffect(() => {
    let cancelled = false;
    const generation = visualGeneration.current;
    (async () => {
      try {
        const res = await fetch(`/api/characters/${character.id}/studio`, {headers:authHeaders()});
        const data = await res.json();
        if (!cancelled && generation===visualGeneration.current && res.ok && data.persisted) setProfile(data.profile);
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, [character.id]);

  const generateProfile = async (withImages: boolean) => {
    const generation=++visualGeneration.current;
    setGenMode(withImages ? 'images' : 'profile');
    setProfileErr('');
    try {
      const res = await fetch(`/api/characters/${character.id}/studio`, {
        method: 'POST',
        headers: { ...authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ generate: withImages, style: character.styleKeywords || undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || '生成失败');
      if(generation===visualGeneration.current)setProfile(data.profile);
      if (withImages && data.generated === 0) {
        setProfileErr('未配置图像引擎或全部视角出图失败,已生成 prompt 档案 (可在配好引擎后重试出图)');
      }
    } catch (e: any) {
      setProfileErr(e?.message || '生成失败');
    } finally {
      setGenMode(null);
    }
  };

  const handleCopy = async () => {
    const text = [
      `【角色名称】${character.name}`,
      character.description ? `【角色描述】${character.description}` : '',
      character.appearance ? `【外貌特征】${character.appearance}` : '',
      costume ? '【服饰】'+costume : '',
      tone ? '【语气】'+tone : '',
      character.styleKeywords ? `【风格关键词】${character.styleKeywords}` : '',
      character.visualTags.length > 0 ? `【视觉标签】${character.visualTags.join('、')}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);

      // Increment usage count in background
      fetch(`/api/characters/${character.id}`, {
        method: 'PUT',
        headers: { ...authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ usageCount: character.usageCount + 1 }),
      }).catch(() => {});
    } catch {
      // fallback: select text
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 flex items-center justify-center"
      style={{ zIndex: 99999 }}
    >
      <div aria-hidden="true" className="absolute inset-0 bg-black/80 backdrop-blur-md" onClick={onClose} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={character.name}
        tabIndex={-1}
        className="relative w-full max-w-md mx-4 rounded-2xl border border-[var(--border)] overflow-hidden flex flex-col outline-none"
        style={{ background: 'rgba(18,18,20,0.98)', maxHeight: '88vh' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-5 pb-4 border-b border-[var(--border)]">
          <h3 className="text-base font-semibold text-white truncate pr-2">{character.name}</h3>
          <button
            onClick={onClose}
            className="text-[var(--muted)] hover:text-white transition-colors p-1 rounded-lg hover:bg-white/10 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-4 flex flex-col gap-4">
          {/* Images */}
          {character.imageUrls.length > 0 && (
            <div className="flex gap-2 flex-wrap">
              {character.imageUrls.map((url, i) => (
                <img loading="lazy" decoding="async" 
                  key={i}
                  src={url}
                  alt={character.name}
                  className="w-20 h-20 object-cover rounded-xl border border-[var(--border)]" />
              ))}
            </div>
          )}

          {!!character.aliases?.length && <p className="break-words text-xs text-gray-400">{uiText("别名 ·")} {character.aliases.join('、')}</p>}
          {character.description && (
            <div>
              <p className="text-[10px] font-medium text-[var(--muted)] uppercase tracking-wider mb-1">{uiText("角色描述")}</p>
              <p className="text-sm text-[var(--soft)] leading-relaxed">{character.description}</p>
            </div>
          )}

          {character.appearance && (
            <div>
              <p className="text-[10px] font-medium text-[var(--muted)] uppercase tracking-wider mb-1">{uiText("外貌特征")}</p>
              <p className="text-sm text-[var(--soft)] leading-relaxed">{character.appearance}</p>
            </div>
          )}

          {character.styleKeywords && (
            <div>
              <p className="text-[10px] font-medium text-[var(--muted)] uppercase tracking-wider mb-1">{uiText("风格关键词")}</p>
              <p className="text-sm text-amber-300/80">{character.styleKeywords}</p>
            </div>
          )}

          {character.visualTags.length > 0 && (
            <div>
              <p className="text-[10px] font-medium text-[var(--muted)] uppercase tracking-wider mb-1.5">{uiText("视觉标签")}</p>
              <div className="flex flex-wrap gap-1.5">
                {character.visualTags.map((tag) => (
                  <span
                    key={tag}
                    className="px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400/80 text-[11px] border border-amber-500/20"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center gap-3 text-[11px] text-[var(--muted)] pt-1">
            <span>{uiText("使用")} {character.usageCount} {uiText("次")}</span>
            <span>·</span>
            <span>{new Date(character.createdAt).toLocaleDateString('zh-CN')}</span>
          </div>

          <CharacterEditions key={character.id} id={character.id} locked={!!genMode}
            onChange={(next,visual)=>{
              if (visual || (editions && (['appearance','costume'] as const).some(k=>latestEdition(next,k).revision!==latestEdition(editions,k).revision))) {
                visualGeneration.current++;
                setProfile(null);
              }
              setEditions(next);
              const appearance=latestEdition(next,'appearance').value;
              if (appearance!==base.appearance) onAppearance(appearance);
            }} />

          {/* v6.0.2 · 角色档案 (多视角设定图 / 小传 / 绑定音色) */}
          <div className="border-t border-[var(--border)] pt-4">
            <p className="text-[10px] font-medium text-[var(--muted)] uppercase tracking-wider mb-2 flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-amber-400" />
              {uiText("角色档案 · 设定图 / 小传 / 音色")}
            </p>

            {profile ? (
              <div className="flex flex-col gap-3">
                {/* 小传 */}
                <div>
                  <p className="text-[10px] text-[var(--muted)] mb-0.5">{uiText("自动小传")}</p>
                  <p className="text-[13px] text-[var(--soft)] leading-relaxed">{profile.bio}</p>
                </div>
                {/* 绑定音色 */}
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-[var(--muted)]">{uiText("绑定音色")}</span>
                  <span className="px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-200 text-[11px] border border-violet-500/25">
                    {profile.voiceLabel}{!profile.voiceMatched && ' ' + uiText("· 默认")}
                  </span>
                </div>
                {/* 多视角设定图 */}
                <div>
                  <p className="text-[10px] text-[var(--muted)] mb-1.5">{uiText("多视角设定图 (turnaround)")}</p>
                  <div className="grid grid-cols-4 gap-2">
                    {profile.turnaround.map((v) => (
                      <div key={v.id} className="flex flex-col items-center gap-1">
                        <div className="aspect-square w-full rounded-lg border border-[var(--border)] bg-black/30 overflow-hidden flex items-center justify-center" title={v.prompt}>
                          {v.imageUrl ? (
                            <img loading="lazy" decoding="async" src={v.imageUrl} alt={v.label} className="w-full h-full object-contain" />
                          ) : (
                            <span className="text-[8.5px] text-[var(--muted)] text-center px-1 leading-tight">{uiText("prompt 就绪")}<br />{uiText("未出图")}</span>
                          )}
                        </div>
                        <span className="text-[10px] text-[var(--soft)]">{v.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-[var(--muted)] leading-relaxed">
                {uiText("还没生成档案。点「生成角色档案」从外观自动出 小传 + 绑定音色 + 多视角设定图 prompt(零成本即时);需要真出图再点「生成设定图」。")}
              </p>
            )}

            {profileErr && <p className="text-[11px] text-amber-300/90 mt-2 leading-relaxed">{profileErr}</p>}

            <div className="flex gap-2 mt-3">
              <button
                onClick={() => generateProfile(false)}
                disabled={genMode !== null}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl text-[12px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/25 hover:bg-amber-500/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {genMode === 'profile' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
                {profile ? uiText("刷新档案") : uiText("生成角色档案")}
              </button>
              <button
                onClick={() => generateProfile(true)}
                disabled={genMode !== null}
                title={uiText("逐视角真出图 (需配置图像引擎, 可能产生费用)")}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl text-[12px] font-medium bg-violet-500/15 text-violet-200 border border-violet-500/25 hover:bg-violet-500/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {genMode === 'images' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                {uiText("生成设定图")}
              </button>
            </div>
          </div>
        </div>

        <div className="px-5 py-4 border-t border-[var(--border)]">
          <button
            onClick={handleCopy}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-medium bg-amber-500/15 text-amber-300 border border-amber-500/25 hover:bg-amber-500/25 transition-all"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4" />
                {uiText("已复制到剪贴板")}
              </>
            ) : (
              <>
                <Clipboard className="w-4 h-4" />
                {uiText("使用角色（复制提示词）")}
              </>
            )}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Main Page ───────────────────────────────────────────────────────────────

export default function CharactersPage() {
  const uiText = useWorkbenchText();
  const [characters, setCharacters] = useState<CharacterItem[]>([]);
  const [loading, setLoading] = useState(true);
  // v12.434:读不到 ≠ 没有。修前两者都塌成 [],页面对一个有 137 条角色的账号说「暂无角色」。
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [selectedCharacter, setSelectedCharacter] = useState<CharacterItem | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    fetchCharacters();
  }, []);

  const fetchCharacters = async () => {
    setLoading(true);
    setLoadError(null);
    // 根因不在 catch,在**没查 res.ok**:401 返回 { message: 'Unauthorized' },
    // Array.isArray 为假 → [],连异常都不算,静静变成「你还没有角色」。
    // v12.434:GET 原本**不带 Authorization**,纯靠 cookie —— 而同一页的写操作是带 Bearer 的。
    // cookie 没了、token 还在时,这一页会单独失败,其它页照常。凭据得跟写操作一致。
    const t = getToken();
    const r = await loadList<CharacterItem>('/api/characters', {
      init: t ? { headers: { Authorization: `Bearer ${t}` } } : undefined,
    });
    if (r.ok) setCharacters(r.items);
    else setLoadError(r.reason);
    setLoading(false);
  };

  const handleSaved = (character: CharacterItem) => {
    setCharacters((prev) => [character, ...prev]);
  };

  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm(uiText("确定删除该角色？"))) return;
    setDeletingId(id);
    try {
      await fetch(`/api/characters/${id}`, { method: 'DELETE' });
      setCharacters((prev) => prev.filter((c) => c.id !== id));
      if (selectedCharacter?.id === id) setSelectedCharacter(null);
    } catch {
      // ignore
    } finally {
      setDeletingId(null);
    }
  };

  const filtered = search.trim()
    ? characters.filter(
        (c) =>
          c.name.toLowerCase().includes(search.toLowerCase()) ||
          c.description.toLowerCase().includes(search.toLowerCase()) ||
          c.visualTags.some((t) => t.toLowerCase().includes(search.toLowerCase())) ||
          c.styleKeywords.toLowerCase().includes(search.toLowerCase())
      )
    : characters;

  return (
    <div>
      {/* Page header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            <Users className="w-6 h-6 text-amber-400" />
            {uiText("角色库")}
          </h2>
          <p className="text-sm text-[var(--muted)] mt-1">
            {uiText("跨项目角色资产 · 共")} {countText(characters.length, loadError)} {uiText("个")}
          </p>
        </div>

        <button
          onClick={() => setShowSaveModal(true)}
          className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium bg-amber-500/15 text-amber-300 border border-amber-500/25 hover:bg-amber-500/25 transition-all shrink-0"
        >
          <Plus className="w-4 h-4" />
          {uiText("保存角色")}
        </button>
      </div>

      {/* Search */}
      <div className="relative mb-6">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--muted)]" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={uiText("搜索角色名称、标签、风格...")}
          className="w-full bg-[rgba(255,255,255,0.04)] border border-[var(--border)] rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-[var(--muted)] outline-none focus:border-amber-500/40 transition-colors"
        />
      </div>

      {/* Grid */}
      {loading ? (
        <div className="text-center py-20 text-gray-500">
          <div className="w-8 h-8 border-2 border-amber-400 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          {uiText("加载中...")}
        </div>
      ) : loadError ? (
        <LoadErrorState what={uiText("角色库")} reason={loadError} onRetry={fetchCharacters} />
      ) : filtered.length === 0 ? (
        <div className="text-center py-20 text-gray-500">
          <Users className="w-12 h-12 mx-auto mb-3 opacity-20" />
          <p className="text-sm">
            {search.trim() ? uiText("没有匹配的角色") : uiText("暂无角色")}
          </p>
          {!search.trim() && (
            <p className="text-xs mt-1 text-gray-600">
              {uiText("点击「保存角色」添加你的第一个角色资产")}
            </p>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filtered.map((character) => (
            <div
              key={character.id}
              className="bg-[rgba(255,255,255,0.04)] border border-[var(--border)] rounded-2xl overflow-hidden group hover:-translate-y-1 hover:shadow-[0_12px_40px_rgba(0,0,0,0.4)] transition-all duration-300 cursor-pointer"
              onClick={() => setSelectedCharacter(character)}
            >
              {/* Image area */}
              <div className="aspect-[7/9] bg-black/30 relative overflow-hidden">
                {character.imageUrls.length > 0 ? (
                  <MediaThumb
                    src={character.imageUrls[0]}
                    alt={character.name}
                    className="w-full h-full object-contain bg-black group-hover:scale-105 transition-transform duration-300"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center">
                    <Users className="w-10 h-10 text-amber-400/20" />
                  </div>
                )}

                {/* Usage badge */}
                {character.usageCount > 0 && (
                  <div className="absolute top-2 right-2 px-1.5 py-0.5 rounded-full bg-black/60 text-[9px] text-amber-300">
                    {uiText("用")} {character.usageCount} {uiText("次")}
                  </div>
                )}

                {/* Action buttons */}
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3">
                  <button
                    onClick={(e) => { e.stopPropagation(); setSelectedCharacter(character); }}
                    className="p-2 rounded-full bg-white/20 text-white hover:bg-white/30 transition-all"
                    title={uiText("查看详情")}
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                  <button
                    onClick={(e) => handleDelete(character.id, e)}
                    disabled={deletingId === character.id}
                    className="p-2 rounded-full bg-rose-500/30 text-rose-300 hover:bg-rose-500/50 transition-all disabled:opacity-50"
                    title={uiText("删除角色")}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Info */}
              <div className="p-3">
                <h4 className="text-sm font-semibold text-white truncate">{character.name}</h4>

                {character.description && (
                  <p className="text-[11px] text-[var(--muted)] mt-1 line-clamp-2 leading-relaxed">
                    {character.description}
                  </p>
                )}

                {/* Visual tags */}
                {character.visualTags.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-2">
                    {character.visualTags.slice(0, 3).map((tag) => (
                      <span
                        key={tag}
                        className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-amber-500/10 text-amber-400/70 text-[10px] border border-amber-500/15"
                      >
                        <Tag className="w-2 h-2" />
                        {tag}
                      </span>
                    ))}
                    {character.visualTags.length > 3 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-white/5 text-[var(--muted)] text-[10px]">
                        +{character.visualTags.length - 3}
                      </span>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between mt-2.5">
                  <span className="text-[10px] text-[var(--muted)]">
                    {new Date(character.createdAt).toLocaleDateString('zh-CN')}
                  </span>
                  {character.styleKeywords && (
                    <span className="text-[10px] text-amber-400/60 truncate max-w-[100px]">
                      {character.styleKeywords}
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modals */}
      {showSaveModal && (
        <SaveCharacterModal
          onClose={() => setShowSaveModal(false)}
          onSaved={handleSaved}
          onExisting={id=>{
            const existing=characters.find(row=>row.id===id);
            if(!existing)return false;
            setShowSaveModal(false);
            setSelectedCharacter(existing);
            return true;
          }}
        />
      )}

      {selectedCharacter && (
        <CharacterDetailModal
          key={selectedCharacter.id}
          character={selectedCharacter}
          onAppearance={(appearance)=>{
            const changed={...selectedCharacter,appearance};
            setSelectedCharacter(current=>current?.id===changed.id?changed:current);
            setCharacters(rows=>rows.map(row=>row.id===changed.id?{...row,appearance}:row));
          }}
          onClose={() => setSelectedCharacter(null)}
        />
      )}
    </div>
  );
}
