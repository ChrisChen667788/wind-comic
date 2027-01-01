'use client';

import { useWorkbenchLocale, useWorkbenchText } from '@/hooks/use-workbench-text';
import { workbenchFormatter } from '@/lib/workbench-formats';

/**
 * v2.23 P0.2 — Storyboard image regen modal.
 *
 * 让用户在 workshop 里改 prompt 重生某一镜的分镜图. 不是重生视频 (那是
 * regenerate-shot), 而是仅画面.
 *
 * UX:
 *   - 显示当前分镜图缩略图 + 原 prompt
 *   - 文本框让用户编辑 prompt
 *   - 切换: 是否锁 Style Bible (默认 on), 是否锁主角脸 (默认 on)
 *   - "重生" 按钮 → SSE 流式拉新图
 *   - 完成后调 onComplete(newUrl)
 */

import { useState } from 'react';
import { textAction, type TextPurpose } from '@/lib/storyboard-text-purpose';
import { StoryboardTextAction } from './storyboard-text-action';
import { CastBlocking } from './cast-blocking';
import { StoryboardReferenceCheck, useReferenceReview } from './storyboard-reference-check';
import { X, CircleNotch as Loader2, ArrowsClockwise as RefreshCw, Sparkle as Sparkles, ImageBroken as ImageOff, Upload, Image as ImagePlus } from '@phosphor-icons/react';
import { useFocusTrap } from '@/hooks/use-focus-trap';
import { PROJECT_ASPECTS, normalizeVideoAspect } from '@/lib/video-aspect';

export interface StoryboardRegenModalProps {
  projectId: string;
  shotNumber: number;
  currentImageUrl?: string;
  currentPrompt?: string;
  defaultAspectRatio?: string;
  onComplete: (newImageUrl: string, newPrompt: string) => void;
  onCancel: () => void;
}

export function StoryboardRegenModal({
  projectId, shotNumber, currentImageUrl, currentPrompt, defaultAspectRatio,
  onComplete, onCancel,
}: StoryboardRegenModalProps) {
  const uiFormat = workbenchFormatter(useWorkbenchLocale());
  const uiText = useWorkbenchText();
  const [savingCast, setSavingCast] = useState(false);
  const [prompt, setPrompt] = useState(currentPrompt || '');
  const [useStyleBible, setUseStyleBible] = useState(true);
  const [useCref, setUseCref] = useState(true);
  // v12.468:默认取项目画幅(修前没有调用方传它,9:16 项目重生也默认 16:9);只给引擎出得了的三种
  const [aspectRatio, setAspectRatio] = useState<string>(normalizeVideoAspect(defaultAspectRatio));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  // v2.24 B: 用户上传的参考图 URL (服务端持久化后的 http URL)
  const [refImageUrl, setRefImageUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  // v12.137 issue #2 镜头语言草图锁:草图 URL(AI 生成或上传)+ 是否用它锁构图
  const [sketchUrl, setSketchUrl] = useState<string | null>(null);
  const [sketchLock, setSketchLock] = useState(false);
  const [sketchBusy, setSketchBusy] = useState(false);

  const [purpose, setPurpose] = useState<TextPurpose>('none');
  const [wording, setWording] = useState('');
  const referenceInput = {
    ...(purpose === 'frame' ? { textPurpose: 'frame' as const } : {}),
    shotNumber, useStyleBible, useCref, referenceImageUrl: refImageUrl || undefined,
    sketchLock: sketchLock && !!sketchUrl, sketchUrl: sketchLock && sketchUrl ? sketchUrl : undefined,
  };
  const review = useReferenceReview(projectId, referenceInput);
  const textAllowed = textAction(purpose, wording, review.report?.glyph).generate;
  const handleGenSketch = async () => {
    if (sketchBusy || busy) return;
    const scene = prompt.trim();
    if (scene.length < 5) { setError(uiText("先填画面描述(≥5 字)再生成草图")); return; }
    setSketchBusy(true); setError(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/shot-sketch`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shotNumber, mode: 'generate', sceneDescription: scene, aspectRatio }),
      });
      const b = await res.json();
      if (!res.ok || !b.sketchUrl) { setError(b?.error || `草图生成失败 (${res.status})`); return; }
      setSketchUrl(b.sketchUrl); setSketchLock(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : uiText("草图生成失败"));
    } finally { setSketchBusy(false); }
  };

  const handleUploadSketch = async (file: File) => {
    if (sketchBusy || busy) return;
    if (file.size > 10 * 1024 * 1024) { setError(uiText("草图过大 (上限 10MB)")); return; }
    setSketchBusy(true); setError(null);
    try {
      const form = new FormData(); form.append('file', file);
      const up = await fetch('/api/upload/character-face', { method: 'POST', body: form });
      const ub = await up.json();
      if (!up.ok || !ub.url) { setError(ub?.error || `上传失败 (${up.status})`); return; }
      // 落成 storyboard-sketch 资产(mode:set),供重生取用
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/shot-sketch`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shotNumber, mode: 'set', imageUrl: ub.url }),
      });
      const b = await res.json();
      if (!res.ok || !b.sketchUrl) { setError(b?.error || `草图落库失败 (${res.status})`); return; }
      setSketchUrl(b.sketchUrl); setSketchLock(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : uiText("草图上传失败"));
    } finally { setSketchBusy(false); }
  };

  // v10.3.6 a11y: Escape + 焦点陷阱 + 焦点归还(此前无任何键盘关闭路径);重生中不响应 Escape
  const dialogRef = useFocusTrap<HTMLDivElement>(true, () => { if (!busy) onCancel(); });

  const handleUploadFile = async (file: File) => {
    if (uploading || busy) return;
    if (file.size > 10 * 1024 * 1024) {
      setError(uiText("参考图过大 (上限 10MB)"));
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/upload/character-face', {
        method: 'POST',
        body: form,
      });
      const body = await res.json();
      if (!res.ok || !body.url) {
        setError(body?.error || `上传失败 (${res.status})`);
        return;
      }
      setRefImageUrl(body.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : uiText("上传失败"));
    } finally {
      setUploading(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    if (uploading || busy) return;
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      await handleUploadFile(file);
    }
  };

  const handleRegen = async () => {
    if (busy || uploading || sketchBusy || savingCast || !review.report || !textAllowed) return;
    const trimmed = prompt.trim();
    if (trimmed.length < 5) {
      setError(uiText("prompt 不能短于 5 字"));
      return;
    }
    setBusy(true);
    setError(null);
    setStatus('启动重生...');

    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/regenerate-storyboard`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(purpose === 'frame' ? { onScreenText: wording.trim() } : {}),
            ...referenceInput, referenceReview: review.report, customPrompt: trimmed, aspectRatio,
          }),
        },
      );
      if (!res.ok) {
        if (res.status === 409) {
          setError(uiText("参考图可用情况已变，未发起生成。请重新核对角色、参考图和草图后再提交。"));
          review.retry();
        } else {
          if (res.status === 402) setError('本次重生超出预算，未调用引擎。请先检查预算。');
          else setError('重生请求失败 (' + res.status + ')，请检查项目权限和输入后重试。');
        }
        return;
      }
      const reader = res.body?.getReader();
      if (!reader) {
        setError(uiText("无法读取响应流"));
        return;
      }
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value);
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const evt = JSON.parse(line.slice(6));
            if (evt.type === 'status') {
              setStatus(evt.data?.message || '处理中...');
            } else if (evt.type === 'complete') {
              const newUrl = evt.data?.imageUrl;
              if (newUrl) {
                onComplete(newUrl, evt.data?.prompt || trimmed);
                return; // close 流程交给父组件
              } else {
                setError(uiText("上游未返新图"));
              }
            } else if (evt.type === 'error') {
              setError(evt.data?.message || uiText("重生失败"));
            }
          } catch { /* skip malformed */ }
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : uiText("重生失败"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-150 outline-none"
      role="dialog"
      aria-modal="true"
      aria-label={uiFormat('regenerate', { shot: shotNumber })}
      tabIndex={-1}
    >
      <div className="w-full max-w-2xl max-h-[90vh] rounded-2xl bg-[var(--cinema-surface)] border border-[var(--cinema-border-hi)] shadow-2xl flex flex-col overflow-hidden">
        {/* header */}
        <div className="px-5 py-3 border-b border-[var(--cinema-border)] bg-[var(--cinema-surface-2)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[var(--cinema-amber)]" />
            <h3 className="text-sm font-semibold text-[var(--cinema-text)]">
              {uiText("改 prompt 重生 · Shot")} {shotNumber}
            </h3>
          </div>
          <button
            onClick={onCancel}
            disabled={busy}
            className="p-1.5 rounded hover:bg-white/10 text-white/60 hover:text-white disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* 当前图 */}
          <div className="cinema-card-hi p-3">
            <div className="cinema-eyebrow mb-2">CURRENT IMAGE</div>
            {currentImageUrl && /^https?:|^\/api\//i.test(currentImageUrl) ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img loading="lazy" decoding="async" 
                src={currentImageUrl}
                alt={`Shot ${shotNumber} current`}
                className="w-full max-h-64 object-contain rounded border border-[var(--cinema-border)] bg-black/40" />
            ) : (
              <div className="w-full h-32 rounded border border-[var(--cinema-border)] bg-black/40 grid place-items-center">
                <ImageOff className="w-6 h-6 opacity-40" />
              </div>
            )}
          </div>

          {/* prompt 编辑 */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="cinema-eyebrow">EDIT PROMPT</label>
              <span className="cinema-mono text-[10px] opacity-50">{prompt.length}/2000</span>
            </div>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={6}
              maxLength={2000}
              disabled={busy}
              placeholder={uiText("改写镜头描述... 例: 把主角换成俯拍角度, 加强情绪冲击")}
              className="w-full px-3 py-2 cinema-mono text-[12px] bg-[var(--cinema-surface-2)] border border-[var(--cinema-border)] rounded focus:outline-none focus:border-[var(--cinema-amber)] resize-y disabled:opacity-50"
            />
          </div>

          <StoryboardTextAction purpose={purpose} value={wording} select={setPurpose} edit={setWording}
            choice={review.report?.glyph} disabled={busy} shot={shotNumber}/>

          {/* v2.24 B: 用户上传参考图 (拖拽或点击) — 优先级高于 Style Bible */}
          <div
            className="cinema-card-hi p-3 space-y-2"
            onDrop={handleDrop}
            onDragOver={(e) => e.preventDefault()}
          >
            <div className="flex items-center justify-between mb-1">
              <div className="cinema-eyebrow flex items-center gap-1.5">
                <ImagePlus className="w-3 h-3" />
                {uiText("参考图 (可选, 优先于 Style Bible)")}
              </div>
              {refImageUrl && (
                <button
                  onClick={() => setRefImageUrl(null)}
                  disabled={busy || uploading}
                  className="cinema-mono text-[10px] opacity-60 hover:text-red-300 disabled:opacity-30"
                >
                  {uiText("✕ 移除")}
                </button>
              )}
            </div>
            {refImageUrl ? (
              <div className="flex gap-2 items-start">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img loading="lazy" decoding="async" 
                  src={refImageUrl}
                  alt="reference"
                  className="w-24 h-16 object-contain bg-black rounded border border-[var(--cinema-amber)]/40" />
                <div className="flex-1 min-w-0">
                  <div className="cinema-mono text-[10px] opacity-80">{uiText("✓ 已上传参考图")}</div>
                  <div className="cinema-mono text-[9px] opacity-60 mt-1">
                    {uiText("优先用这张图作风格参考。勾选画风锁定时，项目画风图也会加入参考列表。")}
                  </div>
                </div>
              </div>
            ) : (
              <label
                className={`flex items-center justify-center gap-2 px-4 py-6 border border-dashed rounded cursor-pointer transition-colors ${
                  busy || uploading
                    ? 'opacity-50 cursor-not-allowed'
                    : 'border-[var(--cinema-border)] hover:border-[var(--cinema-amber)]'
                }`}
              >
                {uploading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin opacity-60" />
                    <span className="cinema-mono text-[11px] opacity-60">{uiText("上传中...")}</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4 opacity-60" />
                    <span className="cinema-mono text-[11px] opacity-60">
                      {uiText("拖一张参考图到此 (或点击选择) — 模型会按这张图风格出")}
                    </span>
                  </>
                )}
                <input
                  type="file"
                  accept="image/*"
                  disabled={busy || uploading}
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) await handleUploadFile(f);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
            )}
          </div>

          {/* 选项 */}
          <div className="cinema-card-hi p-3 space-y-2">
            <div className="cinema-eyebrow mb-1">OPTIONS</div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={useStyleBible}
                onChange={(e) => setUseStyleBible(e.target.checked)}
                disabled={busy}
              />
              <span className="cinema-mono text-[11px]">
                {uiText("锁 Style Bible 画风 (推荐, 防画风跳脱)")}
              </span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={useCref}
                onChange={(e) => setUseCref(e.target.checked)}
                disabled={busy}
              />
              <span className="cinema-mono text-[11px]">
                {uiText("使用本镜出场角色的参考图（最多 3 张）")}
              </span>
            </label>
            <div className="flex items-center gap-2 pt-1">
              <span className="cinema-mono text-[11px] opacity-60">{uiText("画幅:")}</span>
              {PROJECT_ASPECTS.map((a) => (
                <button
                  key={a}
                  onClick={() => setAspectRatio(a)}
                  disabled={busy}
                  className={`cinema-mono text-[10px] px-2 py-0.5 rounded border ${
                    aspectRatio === a
                      ? 'bg-[var(--cinema-amber)]/20 border-[var(--cinema-amber)] text-[var(--cinema-amber)]'
                      : 'border-[var(--cinema-border)] opacity-60 hover:opacity-100'
                  } disabled:opacity-30`}
                >
                  {a}
                </button>
              ))}
            </div>

            {/* v12.137 issue #2:镜头语言草图锁(可选)— AI 生成 / 上传草图 → 锁构图重生 */}
            <div className="pt-2 mt-1 border-t border-[var(--cinema-border)]">
              <div className="flex items-center justify-between mb-1.5">
                <span className="cinema-mono text-[11px] opacity-70">{uiText("🎬 镜头语言草图锁")} <span className="opacity-40">{uiText("(可选 · 用草图锁构图/机位)")}</span></span>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={handleGenSketch}
                  disabled={sketchBusy || busy}
                  className="cinema-btn-ghost !text-[10px] !py-1 disabled:opacity-40"
                  title={uiText("AI 按上方画面描述出一张粗线稿构图草图")}
                >
                  {sketchBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />} {uiText("AI 生成草图")}
                </button>
                <label className="cinema-btn-ghost !text-[10px] !py-1 cursor-pointer disabled:opacity-40">
                  <Upload className="w-3 h-3" /> {uiText("上传草图")}
                  <input type="file" accept="image/*" className="hidden" disabled={sketchBusy || busy}
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUploadSketch(f); }} />
                </label>
                {sketchUrl && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={sketchLock} onChange={(e) => setSketchLock(e.target.checked)} disabled={busy} />
                    <span className="cinema-mono text-[10px]">{uiText("重生时用草图锁构图")}</span>
                  </label>
                )}
              </div>
              {sketchUrl && (
                <div className="mt-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={sketchUrl} alt={uiText("构图草图")} className="max-h-24 rounded border border-[var(--cinema-border)]" />
                  <div className="cinema-mono text-[9px] opacity-40 mt-1">{uiText("软构图约束:草图定布局/机位,细节配色仍按 prompt(非默认,勾选生效)")}</div>
                </div>
              )}
            </div>
          </div>

          <CastBlocking key={JSON.stringify([projectId, shotNumber])} projectId={projectId} shotNumber={shotNumber} enabled={useCref} disabled={busy} saving={setSavingCast} refresh={review.retry} />
          {(purpose === 'none' || purpose === 'frame') && <StoryboardReferenceCheck {...review} />}
          {/* 状态 / 错误 */}
          {busy && (
            <div className="cinema-card p-3 border-[var(--cinema-amber)]/30 inline-flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--cinema-amber)]" />
              <span className="cinema-mono text-[11px] opacity-80">{status}</span>
            </div>
          )}
          {error && (
            <div className="cinema-card p-3 border-[var(--cinema-red)]/40">
              <span className="cinema-mono text-[11px] text-[var(--cinema-red)]">✗ {error}</span>
            </div>
          )}
        </div>

        {/* footer */}
        <div className="px-5 py-3 border-t border-[var(--cinema-border)] bg-[var(--cinema-surface-2)] flex flex-wrap items-center justify-between gap-2">
          <span className="cinema-mono text-[10px] opacity-50">
            {uiText("核对不消耗额度，重生可能收费。")}
          </span>
          <div className="flex items-center gap-2 ml-auto shrink-0 whitespace-nowrap">
            <button
              onClick={onCancel}
              disabled={busy}
              className="cinema-btn !px-3 !py-1.5 !text-[11px] disabled:opacity-40"
            >
              {uiText("取消")}
            </button>
            <button
              onClick={handleRegen}
              disabled={busy || uploading || sketchBusy || savingCast || !review.report || !textAllowed || prompt.trim().length < 5 || prompt.trim().length > 2000}
              className="cinema-btn cinema-btn-primary !px-3 !py-1.5 !text-[11px] inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              {busy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {busy ? uiText("重生中...") : uiText("重生这一镜")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
