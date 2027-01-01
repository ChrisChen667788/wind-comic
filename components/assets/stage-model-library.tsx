'use client';

import { useWorkbenchLocale, useWorkbenchText } from '@/hooks/use-workbench-text';
import { workbenchFormatter } from '@/lib/workbench-formats';

/**
 * components/assets/stage-model-library (v13.35) — 3D 模型素材库。
 *
 * 两处共用:素材库页(`mode="manage"`,上传 / 改 / 删)与导演台(`mode="pick"`,挑一件摆上台)。
 * 搜索、排序、「这一镜用得上」都走 lib/stage-models 的同一套规则;自带白模不经接口,断网也能用。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CircleNotch, CubeFocus, MagicWand, PencilSimple, Plus, Trash, UploadSimple } from '@phosphor-icons/react';
import { getToken } from '@/lib/auth';
import { loadList } from '@/lib/load-list';
import {
  AXIS_CN, BUILTIN_MODELS, GRADE_HINT, measureAxis, MODEL_CATEGORIES, MODEL_FILE_MAX_MB, MODEL_GRADES, MODEL_NAME_MAX, rankModels, suggestForShot,
  type ModelCategory, type ModelGrade, type StageModel,
} from '@/lib/stage-models';
import { ModelScalePreview, type ScalePreview } from './model-scale-preview';
import { resizeModel, type ModelUnit } from '@/lib/model-units';
import { revisionState } from '@/lib/model-revision';
import { inspectModel } from '@/lib/model-inspection';
import { readGlb } from '@/lib/glb';
import { ModelHealth } from './model-health';
import { ModelNeighbors } from './model-neighbors';
import { ModelComparison } from './model-comparison';
import { StageModelGenerator } from './stage-model-generator';

const authInit = (init: RequestInit = {}): RequestInit => {
  const t = getToken();
  return t ? { ...init, headers: { ...init.headers, Authorization: `Bearer ${t}` } } : init;
};

const CATEGORY_TABS = [['all', '全部'], ...Object.entries(MODEL_CATEGORIES)] as [ModelCategory | 'all', string][];
const field = 'bg-transparent border border-[var(--cinema-border)] rounded px-1.5 py-1 text-[11px]';
const pill = (on: boolean) => `px-2 py-0.5 rounded border text-[11px] ${on ? 'border-[var(--cinema-amber)]' : 'border-[var(--cinema-border)] opacity-60 hover:opacity-100'}`;
const meters = (n: number) => (n >= 10 ? n.toFixed(0) : n.toFixed(n < 1 ? 2 : 1));

export function StageModelLibrary({ mode = 'manage', onPick, shotText, busyHint }: {
  mode?: 'manage' | 'pick';
  onPick?: (m: StageModel) => void;
  /** 这一镜的画面描述:据此把库里用得上的排到最前 */
  shotText?: string;
  busyHint?: string;
}) {
  const uiFormat = workbenchFormatter(useWorkbenchLocale());
  const uiText = useWorkbenchText();
  const [mine, setMine] = useState<StageModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [category, setCategory] = useState<ModelCategory | 'all'>('all');
  const [grade, setGrade] = useState<ModelGrade | ''>('');
  const [tagText, setTagText] = useState('');
  const [q, setQ] = useState('');
  const [uploading, setUploading] = useState(false);
  const [recovered, setRecovered] = useState<{id:string;at:number}>();
  const [similar, setSimilar] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  /** 生成面板;带着这段描述打开 */
  const [generating, setGenerating] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true); setLoadError('');
    const r = await loadList<StageModel>('/api/stage-models', { init: authInit(), pick: (b) => (b as { models?: unknown })?.models });
    if (r.ok) setMine(r.items); else setLoadError(r.reason);
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const all = useMemo(() => [...mine, ...BUILTIN_MODELS], [mine]);
  const tags = useMemo(() => tagText.split(/[,，、;；]/).map(t => t.trim()).filter(Boolean), [tagText]);
  const shown = useMemo(() => rankModels(all, { category: category === 'all' ? undefined : category, grade: grade || undefined, q, tags }), [all, category, grade, q, tags]);
  const suggested = useMemo(() => (mode === 'pick' && !q.trim() ? suggestForShot(shotText, shown) : []), [mode, q, shotText, shown]);

  const [preview, setPreview] = useState<ScalePreview>();
  async function exportRevision(model: StageModel) {
    if (uploading) return;
    setUploading(true); setMsg(null);
    try {
      const response = await fetch('/api/stage-models/' + encodeURIComponent(model.id) + '/blender', authInit({ cache: 'no-store' }));
      if (!response.ok) throw new Error((await response.json()).error || '原件不可用');
      const link = document.createElement('a');
      const url = URL.createObjectURL(await response.blob());
      link.href = url; link.download = 'blender-revision.zip'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setMsg({ text: '已生成工作副本。原始模型可能含作者信息，请核对后再分享。' });
    } catch { setMsg({ text: '导出失败，请核对模型原件。', bad: true }); }
    finally { setUploading(false); }
  }

  function inspect(file: File, original?: StageModel) {
    setPreview(undefined);
    setMsg(null);
    if (!/\.glb$/i.test(file.name)) return setMsg({ text: '只收 .glb 文件 —— Blender、Tripo 等工具导出时选 glTF Binary (.glb)', bad: true });
    if (file.size > MODEL_FILE_MAX_MB * 1024 * 1024) return setMsg({ text: `文件超过 ${MODEL_FILE_MAX_MB}MB,请先减面或压缩贴图`, bad: true });
    setUploading(true);
    const reader = new FileReader();
    const failed = () => { setUploading(false); setMsg({ text: '文件无法读取，请重新选择。', bad: true }); };
    reader.onerror = failed;
    reader.onabort = failed;
    reader.onload = () => {
      setUploading(false);
      if (!(reader.result instanceof ArrayBuffer)) return failed();
      const parsed = readGlb(new Uint8Array(reader.result));
      if (!parsed.ok) return setMsg({ text: parsed.error, bad: true });
      const { min, max } = parsed.mesh;
      setPreview({ file, original, inspection: inspectModel(parsed.mesh, file.size), bounds: { min, max }, category: original?.category ?? (category === 'all' ? 'prop' : category) });
    };
    try { reader.readAsArrayBuffer(file); } catch { failed(); }
  }

  async function upload(unit: ModelUnit, yaw: number) {
    if (!preview || uploading) return;
    setUploading(true);
    setMsg(null);
    try {
      const form = new FormData();
      form.set('file', preview.file);
      form.set('category', preview.category);
      if (preview.original) {
        form.set('revisionOf', preview.original.id);
        form.set('revisionState', revisionState(preview.original));
      }
      form.set('fileUnit', unit);
      form.set('yawOffsetDeg', String(yaw));
      const r = await fetch('/api/stage-models', authInit({ method: 'POST', body: form }));
      const b = await r.json().catch(() => ({}));
      if (!r.ok || !b.model) throw new Error(b.error || b.message || `HTTP ${r.status}`);
      setMine((list) => [b.model, ...list.filter((m) => m.id !== b.model.id)]);
      setPreview(undefined);
      // 让刚传的这件一定看得到:清掉会把它筛掉的条件
      setQ(''); setGrade(''); setTagText(''); if (category !== 'all') setCategory(b.model.category);
      setEditing(b.model.id);
      if (preview.original && !b.reused) {
        setMsg({ text: '修订已单独入库。原镜头未改动，可在导演台切换档位并随时切回。' });
        return;
      }
      setMsg({ text: b.reused ? `库里已经有这个文件(「${b.model.name}」),直接用它,没有重复存` : `已入库 —— 核对一下分类、实际尺寸和英文名` });
    } catch (e) {
      setMsg({ text: `上传失败:${e instanceof Error ? e.message : String(e)}`, bad: true });
    } finally { setUploading(false); }
  }

  async function save(id: string, patch: Record<string, unknown>): Promise<string | null> {
    try {
      const r = await fetch(`/api/stage-models/${id}`, authInit({ method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }));
      const b = await r.json().catch(() => ({}));
      if (!r.ok || !b.model) return b.error || b.message || `HTTP ${r.status}`;
      setMine((list) => list.map((m) => (m.id === id ? b.model : m)));
      return null;
    } catch (e) { return e instanceof Error ? e.message : String(e); }
  }

  async function remove(m: StageModel) {
    setMsg(null);
    try {
      const check = await fetch(`/api/stage-models/${m.id}`, authInit({ cache: 'no-store' }));
      if (!check.ok) throw new Error('无法核对镜头引用，请刷新素材库后重试');
      const { references } = await check.json() as { references: Array<{ title: string; shot: number }> };
      const list = references.slice(0, 8).map(ref =>
        `《${ref.title.replace(/\s+/g, ' ').slice(0, 36)}》第 ${ref.shot} 镜`).join('\n');
      const summary = references.length
        ? `当前可见的 ${references.length} 个镜头正在使用这件模型。\n${list}${references.length > 8 ? '\n…' : ''}`
        : '当前可见的镜头中没有找到引用。';
      if (!confirm(`从素材库移除「${m.name}」？\n${summary}\n已保存的镜头会保留模型快照。`)) return;
      const r = await fetch(`/api/stage-models/${m.id}`, authInit({ method: 'DELETE' }));
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error || b.message || `HTTP ${r.status}`);
      setMine((list) => list.filter((x) => x.id !== m.id));
      setEditing((e) => (e === m.id ? null : e));
    } catch (e) { setMsg({ text: `移除失败:${e instanceof Error ? e.message : String(e)}`, bad: true }); }
  }

  const source = all.find(m => m.id === similar);
  const editingModel = mine.find((m) => m.id === editing);
  const grid = mode === 'pick' ? 'grid grid-cols-3 sm:grid-cols-4 gap-2' : 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6 gap-3';
  const card = (m: StageModel) => (
    <ModelCard key={m.id === recovered?.id ? m.id + recovered.at : m.id} model={m} mode={mode} onPick={onPick} onSimilar={() => setSimilar(m.id)} onEdit={m.builtin ? undefined : () => setEditing(m.id === editing ? null : m.id)} onRemove={m.builtin ? undefined : () => remove(m)} />
  );

  return (
    <div data-stage-model-library={mode} className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <div role="group" aria-label={uiText("分类")} className="flex gap-1">
          {CATEGORY_TABS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={category === id} onClick={() => setCategory(id)} className={pill(category === id)}>{label}</button>
          ))}
        </div>
        <select aria-label={uiText("精细度")} value={grade} onChange={(e) => setGrade(e.target.value as ModelGrade | '')} className={field}>
          <option value="">{uiText("全部精细度")}</option>
          {(Object.keys(MODEL_GRADES) as ModelGrade[]).map((g) => <option key={g} value={g}>{MODEL_GRADES[g]}</option>)}
        </select>
        <input type="search" aria-label={uiText("搜索模型")} placeholder={uiText("搜名字、标签")} value={q} onChange={(e) => setQ(e.target.value)} className={`${field} min-w-0 flex-1 max-w-56`} />
        <input aria-label={uiText("同时包含标签")} value={tagText} onChange={e => setTagText(e.target.value)}
          placeholder={uiText("同时包含标签，用顿号分隔")} maxLength={260} className={`${field} min-w-0 w-44`} />
        {(q || grade || tagText || category !== 'all') && <button type="button" className={pill(false)}
          onClick={() => { setQ(''); setGrade(''); setTagText(''); setCategory('all'); }}>{uiText("清空筛选")}</button>}
        <button type="button" aria-expanded={generating !== null} onClick={() => setGenerating((g) => (g === null ? q.trim() : null))}
          title={uiText("用 Tripo 生成一件;先在库里找,找到就不花钱")}
          className="ml-auto flex items-center gap-1 px-2 py-1 rounded border border-[var(--cinema-border)] hover:border-[var(--cinema-amber)] text-[11px]">
          <MagicWand size={12} /> {uiText("生成模型")}
        </button>
        <button type="button" disabled={uploading} onClick={() => fileRef.current?.click()}
          title={`上传 GLB 模型(≤ ${MODEL_FILE_MAX_MB}MB),先预览尺寸和朝向，确认后才上传入库`}
          className="flex items-center gap-1 px-2 py-1 rounded border border-[var(--cinema-border)] hover:border-[var(--cinema-amber)] text-[11px] disabled:opacity-50">
          {uploading ? <CircleNotch size={12} className="animate-spin" /> : <UploadSimple size={12} />} {uiText("上传模型")}
        </button>
        <input ref={fileRef} type="file" accept=".glb,model/gltf-binary" hidden aria-label={uiText("选择 GLB 文件")}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) inspect(f); }} />
      </div>

      {busyHint && <p className="text-[11px] opacity-70">{busyHint}</p>}
      {preview && <ModelScalePreview preview={preview} busy={uploading} cancel={() => { setPreview(undefined); setMsg(null); }} confirm={upload} />}
      {msg && <p role={msg.bad ? 'alert' : 'status'} className={`text-[11px] ${msg.bad ? 'text-[var(--cinema-amber)]' : 'opacity-75'}`}>{msg.text}</p>}
      {loadError && (
        <p role="alert" className="text-[11px] text-[var(--cinema-amber)]">
          {uiText("你自己的模型没读出来(")}{loadError}{uiText("),下面只有自带的白模。")}<button type="button" onClick={load} className="underline">{uiText("重试")}</button>
        </p>
      )}
      <StageModelGenerator open={generating !== null} seed={generating ?? ''} request={authInit} category={category === 'all' ? 'prop' : category}
        renderMatch={(m) => <ModelCard key={m.id} model={m} mode={mode} onPick={onPick} />} onClose={() => setGenerating(null)}
        onDone={(m, job) => {
          setMine((list) => [m, ...list.filter((x) => x.id !== m.id)]);
          setQ(''); setGrade(''); setTagText('');
          setEditing(m.id);
          const account = job.channel === 'studio' ? '网页' : job.channel === 'api' ? '开发者' : '';
          const charge = job.estimated
            ? `，${account}${job.credits ? `预计 ${job.credits} 分，` : ''}实扣待核对`
            : job.credits ? `,${account}实扣 ${job.credits} 积分` : '';
          setMsg({ text: `「${m.name}」生成好了,已入库${charge}。请核对实际尺寸、朝向和英文名。` });
        }} />
      {editingModel && <div className="space-y-2 rounded border border-[var(--cinema-border)] p-2 text-xs">
        <p>Blender 修订 · {editingModel.name}</p>
        <p>按已保存的尺寸导出工作副本。精修后导入自包含 GLB，确认前可核对尺寸与面数。</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={uploading} className={pill(false)} onClick={() => void exportRevision(editingModel)}>导出 Blender 修订包</button>
          <label className={pill(false)}>导入修订<input aria-label="导入修订" type="file" disabled={uploading} accept=".glb,model/gltf-binary" className="sr-only" onChange={e => {
            const file = e.target.files?.[0]; e.target.value = ''; if (file) inspect(file, editingModel);
          }} /></label>
        </div>
      </div>}
      {editingModel && <ModelHealth key={revisionState(editingModel)} model={editingModel} onRecovered={thumbnail => {
        setRecovered({ id:editingModel.id, at:Date.now() });
        setMine(list => list.map(row => row.id === editingModel.id ? { ...row, thumbnail } : row));
      }} />}
      {editingModel && <ModelComparison key={'compare-' + editingModel.id} model={editingModel} items={mine} />}
      {editingModel && <ModelEditor key={editingModel.id} model={editingModel} onSave={(p) => save(editingModel.id, p)} onClose={() => setEditing(null)} />}

      {source && <ModelNeighbors key={source.id} source={source} models={all} onPick={mode === 'pick' ? onPick : undefined} onClose={() => setSimilar(null)} />}
      {suggested.length > 0 && (
        <section data-suggested aria-label={uiText("这一镜用得上")}>
          <p className="mb-1 text-[11px] opacity-70">{uiText("这一镜的描述里提到的,库里已经有:")}</p>
          <div className={grid}>{suggested.map(card)}</div>
          <p className="mt-2 mb-1 text-[11px] opacity-70">{uiText("全部")}</p>
        </section>
      )}
      {loading && !mine.length && <p className="text-[11px] opacity-60">{uiText("正在读你的模型…")}</p>}
      {shown.length ? <div className={grid} data-model-grid>{shown.map(card)}</div> : (
        <div className="py-8 text-center text-[12px] opacity-60">
          <CubeFocus size={28} className="mx-auto mb-2 opacity-50" />
          {tags.length ? uiText("没有同时带这些标签的模型，请调整筛选条件。") : q.trim() ? <>{uiText("没有找到「")}{q.trim()}」<button type="button" onClick={() => setGenerating(q.trim())} className="ml-2 underline">{uiText("生成一件")}</button></> : category === 'character' ? uiText("还没有角色模型 —— 上传一个 GLB,可以在导演台里替换人偶") : uiText("这一类还没有模型")}
        </div>
      )}
    </div>
  );
}

function ModelCard({ model: m, mode, onPick, onEdit, onRemove, onSimilar }: {
  onSimilar?: () => void;
  model: StageModel; mode: 'manage' | 'pick'; onPick?: (m: StageModel) => void; onEdit?: () => void; onRemove?: () => void;
}) {
  const locale = useWorkbenchLocale();
  const uiFormat = workbenchFormatter(locale);
  const faces = (locale === 'zh-CN' || locale === 'zh-TW') && m.triangles >= 10_000
    ? (m.triangles / 10_000).toFixed(1) + (locale === 'zh-CN' ? ' 万面' : ' 萬面')
    : uiFormat('faces', { count: m.triangles });
  const uiText = useWorkbenchText();
  const picture = (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={m.thumbnail} alt="" loading="lazy" className="aspect-square w-full object-contain bg-[#f8f8f8]" />
      <span className="absolute top-1 left-1 rounded bg-black/65 px-1 py-0.5 text-[10px] text-white">{MODEL_CATEGORIES[m.category]} · {MODEL_GRADES[m.grade]}</span>
      {m.usedCount > 0 && <span className="absolute top-1 right-1 rounded bg-[var(--cinema-amber)] px-1 py-0.5 text-[10px] text-black">{uiText("用过")} {m.usedCount} {uiText("镜")}</span>}
    </>
  );
  return (
    <div data-model-card={m.id} className="overflow-hidden rounded-md border border-[var(--cinema-border)] hover:border-[var(--cinema-amber)]">
      {mode === 'pick' ? (
        <button type="button" onClick={() => onPick?.(m)} aria-label={uiFormat('placeModel', { name: m.name })} className="relative block w-full">{picture}</button>
      ) : <div className="relative">{picture}</div>}
      <div className="p-1.5 text-[11px]">
        <div className="flex items-center gap-1">
          <span className="truncate font-medium" title={m.name}>{m.name}</span>
          {m.modelGroup && <span className="truncate text-[10px] opacity-70" title={m.modelGroup}>组 · {m.modelGroup}</span>}
          {m.builtin ? <span className="ml-auto shrink-0 text-[10px] opacity-50">{uiText("自带")}</span> : (
            <span className="ml-auto flex shrink-0 gap-1">
              {onEdit && <button type="button" onClick={onEdit} aria-label={uiFormat('editModel', { name: m.name })} className="opacity-60 hover:opacity-100"><PencilSimple size={12} /></button>}
              {onRemove && <button type="button" onClick={onRemove} aria-label={uiFormat('removeModel', { name: m.name })} className="opacity-60 hover:opacity-100"><Trash size={12} /></button>}
            </span>
          )}
        </div>
        <p className="mt-0.5 truncate text-[10px] opacity-60" title={uiFormat('modelDimensions', { faces })}>
          {meters(m.size.w)}×{meters(m.size.h)}×{meters(m.size.d)} {uiText("米 ·")} {faces}
        </p>
        {onSimilar && <button type="button" aria-label={`查找与${m.name}相似的模型`} onClick={onSimilar} className="mt-1 underline">找相似</button>}
      </div>
    </div>
  );
}

function ModelEditor({ model: m, onSave, onClose }: { model: StageModel; onSave: (p: Record<string, unknown>) => Promise<string | null>; onClose: () => void }) {
  const uiText = useWorkbenchText();
  const axis = measureAxis(m.size);
  const [name, setName] = useState(m.name);
  const [category, setCategory] = useState(m.category);
  const [grade, setGrade] = useState(m.grade);
  const [group, setGroup] = useState(m.modelGroup ?? '');
  const [promptEn, setPromptEn] = useState(m.promptEn);
  const [tags, setTags] = useState(m.tags.join('、'));
  const [measure, setMeasure] = useState(String(m.size[axis]));
  const measureM = Number(measure);
  const preview = measureM === m.size[axis] ? m.size : resizeModel(m.size, measureM);
  const sizeError = '调整时请输入 0.01 到 300 米，换算后各边均不得超过 300 米';
  const [yaw, setYaw] = useState(m.yawOffsetDeg);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true); setError('');
    if (!preview) { setError(sizeError); setSaving(false); return; }
    const err = await onSave({
      name, category, grade, promptEn, tags,
      ...(group.trim() !== (m.modelGroup ?? '') ? { modelGroup: group.trim() } : {}),
      // 未改动时保留原始尺寸，避免不必要的二次缩放。
      ...(measureM !== m.size[axis] ? { measureM } : {}),
      yawOffsetDeg: yaw,
    });
    setSaving(false);
    if (err) setError(err); else onClose();
  }
  return (
    <form onSubmit={submit} data-model-editor={m.id} className="flex gap-3 rounded-md border border-[var(--cinema-amber)]/50 p-2 text-[11px]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={m.thumbnail} alt={m.name} className="h-24 w-24 shrink-0 rounded bg-[#f8f8f8] object-contain" />
      <div className="grid min-w-0 flex-1 gap-1.5 sm:grid-cols-2">
        <label className="flex items-center gap-1">{uiText("名字")}<input value={name} maxLength={MODEL_NAME_MAX} onChange={(e) => setName(e.target.value)} className={`${field} min-w-0 flex-1`} /></label>
        <div className="flex gap-1">
          <select aria-label={uiText("分类")} value={category} onChange={(e) => setCategory(e.target.value as ModelCategory)} className={`${field} flex-1`}>
            {(Object.keys(MODEL_CATEGORIES) as ModelCategory[]).map((c) => <option key={c} value={c}>{MODEL_CATEGORIES[c]}</option>)}
          </select>
          <select aria-label={uiText("模型精细度")} value={grade} title={GRADE_HINT[grade]} onChange={(e) => setGrade(e.target.value as ModelGrade)} className={`${field} flex-1`}>
            {(Object.keys(MODEL_GRADES) as ModelGrade[]).map((g) => <option key={g} value={g}>{MODEL_GRADES[g]}</option>)}
          </select>
        </div>
        <label className="flex items-center gap-1" title={uiText("会进提示词,例如 red wooden chair;不填就不进")}>{uiText("英文名")}<input value={promptEn} maxLength={60} placeholder={uiText("进提示词,不填就不进")} onChange={(e) => setPromptEn(e.target.value)} className={`${field} min-w-0 flex-1`} /></label>
        <label className="flex items-center gap-1">模型组<input value={group} maxLength={40} placeholder="同一物件的各档填写相同组名" onChange={e => setGroup(e.target.value)} className={`${field} min-w-0 flex-1`} /></label>
        <p className="text-[11px] opacity-70">同类别、同组的模型可在导演台切换档位。清空组名即可退出。</p>
        <label className="flex items-center gap-1" title={uiText("镜头描述里出现这些词时,会推荐这件模型")}>{uiText("标签")}<input value={tags} placeholder={uiText("用顿号分开")} onChange={(e) => setTags(e.target.value)} className={`${field} min-w-0 flex-1`} /></label>
        <label className="flex items-center gap-1" title={uiText("3D 软件导出的单位常常不准,按实物填")}>
          {uiText("实际")}{AXIS_CN[axis]}<input type="number" min={measureM === m.size[axis] ? undefined : 0.01} max={300} step="any" value={measure} onChange={(e) => setMeasure(e.target.value)} className={`${field} w-20`} />{uiText("米")}
        </label>
        <output aria-label={uiText("校准尺寸")} className="text-[11px] text-[var(--muted)]">
          {preview ? `宽 ${preview.w} × 高 ${preview.h} × 深 ${preview.d} 米` : sizeError}
        </output>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => setYaw((yaw + 90) % 360)} title={uiText("缩略图里看到的不是正面时,转到正面朝前再保存")} className={pill(false)}>{uiText("正面转 90°")}</button>
          <span className="opacity-60">{yaw ? `已转 ${yaw}°` : uiText("未转")}</span>
        </div>
        <div className="flex items-center gap-2 sm:col-span-2">
          <button type="submit" disabled={saving} className="rounded border border-[var(--cinema-amber)] px-2.5 py-1 disabled:opacity-50">{saving ? uiText("保存中…") : uiText("保存")}</button>
          <button type="button" onClick={onClose} className="opacity-60 hover:opacity-100">{uiText("取消")}</button>
          {error && <span role="alert" className="text-[var(--cinema-amber)]">{error}</span>}
        </div>
      </div>
    </form>
  );
}

/** 「加一件」按钮:导演台里用,样式与「添加人物」一致 */
export function AddModelButton({ open, onClick, disabled, title }: { open: boolean; onClick: () => void; disabled?: boolean; title?: string }) {
  const uiText = useWorkbenchText();
  return (
    <button type="button" aria-expanded={open} onClick={onClick} disabled={disabled} title={title}
      className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-[var(--cinema-border)] text-[10px] disabled:opacity-40">
      <Plus size={10} /> {open ? uiText("收起素材库") : uiText("从素材库加模型")}
    </button>
  );
}
