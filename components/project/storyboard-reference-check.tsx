'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';
import { useState, useEffect } from 'react';
import type { StoryboardReceipt } from '@/lib/storyboard-reference-receipt';

export function useReferenceReview(
  projectId: string,
  input: {
    shotNumber: number;
    textPurpose?: 'frame';
    useStyleBible: boolean;
    useCref: boolean;
    referenceImageUrl?: string;
    sketchLock: boolean;
    sketchUrl?: string;
  },
) {
  const endpoint = '/api/projects/' + encodeURIComponent(projectId) + '/regenerate-storyboard';
  // No prompt in this request. Older servers will reject it before starting a job.
  const body = JSON.stringify({ ...input, previewReferences: true });
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ key: string; report: StoryboardReceipt | null }>();
  const key = [endpoint, body, revision].join('\n');
  useEffect(() => {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(async () => {
      let report: StoryboardReceipt | null = null;
      timeout = setTimeout(() => {
        controller.abort();
        setState({ key, report: null });
      }, 12000);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          signal: controller.signal,
          body,
        });
        if (res.ok) {
          const result = await res.json();
          if (
            Number.isInteger(result?.unique) &&
            typeof result.revision === 'string' &&
            /^[A-Za-z0-9_-]{43}$/.test(result.revision) &&
            typeof result.textFallback === 'boolean' &&
            ['legacy', 'plugin', 'demo', 'fallback'].includes(result.mode)
          )
            report = result;
        }
      } catch {
        /* Aborted previews never overwrite later selections. */
      } finally {
        clearTimeout(timeout);
        if (!controller.signal.aborted) setState({ key, report });
      }
    }, 150);
    return () => {
      clearTimeout(timer);
      clearTimeout(timeout);
      controller.abort();
    };
  }, [key, endpoint, body]);
  return { report: state?.key === key ? state.report : undefined, retry: () => setRevision((v) => v + 1) };
}

export function StoryboardReferenceCheck({ report: r, retry }: ReturnType<typeof useReferenceReview>) {
  const uiText = useWorkbenchText();
  if (r === undefined)
    return (
      <p role="status" className="text-xs opacity-80">
        {uiText("正在核对参考图…")}
      </p>
    );
  if (!r)
    return (
      <div role="alert" className="text-xs text-amber-300">
        {uiText("参考图核对失败，尚未生成。")}
        <button type="button" className="underline px-2" onClick={retry}>
          {uiText("重新核对")}
        </button>
      </div>
    );
  return (
    <section
      aria-label={uiText("生成前参考图核对")}
      role="status"
      className="cinema-card p-3 text-xs leading-relaxed space-y-1"
    >
      <h4 className="font-medium">
        {uiText("参考图去重后")} {r.unique} {uiText("张 · 内嵌")} {r.inline} {uiText("· 外链")} {r.remote}
      </h4>
      <p className="opacity-80">
        {uiText("角色")} {r.characters} {uiText("· 风格")} {r.style} {uiText("· 手动上传")} {r.upload}{uiText("。同图可兼用。外链未试取。")}
      </p>
      {!r.glyph && r.orderedEdits && (r.orderedEdits.length > 0 ? (
        <p>多图编辑可用方式 · {r.orderedEdits.map(kind => kind === 'h3' ? 'H3 图片列表' : 'Gemini 内嵌图片').join('、')}。
          按上传图、画风、角色顺序去重。可在提示词中指定图 1、图 2。外链能否读取以提交时为准。</p>
      ) : (
        <p className="text-amber-300">暂无匹配的 H3 或 Gemini 多图编辑方式。可只保留一张角色图，或换用支持当前数量的图片编辑插件。</p>
      ))}
      {r.missing > 0 && (
        <p className="text-amber-300">{uiText("有")} {r.missing} {uiText("张无法读取，已排除。请重新上传或换图。")}</p>
      )}
      {r.missingCast > 0 && <p className="text-amber-300">{uiText("有")} {r.missingCast} {uiText("位出场角色缺少独立参考图。")}</p>}
      {r.overLimit > 0 && (
        <p className="text-amber-300">{uiText("本镜最多选 3 张角色图，另有")} {r.overLimit} {uiText("张超限未选。")}</p>
      )}
      {r.layout === 'missing' && <p className="text-amber-300">{uiText("草图读取失败，将不锁构图。")}</p>}
      {r.layout === 'separate' && (
        <p>
          {uiText("草图另计，仅支持构图的内置引擎可用。")}{r.layoutDropped > 0 && '合入草图时，参考列表限 4 张，另有 ' + r.layoutDropped + ' 张会被截断。'}
        </p>
      )}
      {r.glyph ? <p>{r.glyph.engine ? '画面内文字只使用已核对的字形引擎。' : '请先检查上方文字用途提示，尚未生成。'}</p> : r.mode === 'demo' ? (
        <p>{uiText("演示模式不会提交给外部图像引擎。")}</p>
      ) : (
        <>
          {r.mode === 'fallback' && (
            <p className="text-amber-300">
              {r.textFallback
                ? uiText("没有可用插件能接收本次图片组合，将先尝试仅按文字生成。如需保留参考图，请先调整选择。")
                : uiText("没有可用插件能接收本次图片组合，将尝试内置引擎。")}
            </p>
          )}
          {r.mode === 'plugin' && r.textFallback && (
            <p className="text-amber-300">{uiText("如果带图插件都没有成功，将尝试仅按文字生成。")}</p>
          )}
          {!r.textFallback && (
            <p className="opacity-80">
              {r.mode === 'plugin' ? uiText("优先使用匹配的插件。") : r.mode === 'legacy' ? uiText("使用内置引擎。") : ''}
              {r.unique > 0 ? uiText("实际接收数量取决于最终引擎，回退时可能只按文字生成。") : uiText("未带角色或风格图。")}
            </p>
          )}
        </>
      )}
    </section>
  );
}
