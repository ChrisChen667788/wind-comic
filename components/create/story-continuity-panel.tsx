'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

import { useMemo, useState } from 'react';
import type { Breakdown } from '@/lib/script-intent';
import { storyContinuity, type StoryPoint } from '@/lib/story-continuity';

export function StoryContinuityPanel({
  draft,
  locate,
}: {
  draft: Extract<Breakdown, { ok: true }>;
  locate: (line: number) => void;
}) {
  const uiText = useWorkbenchText();
  const report = useMemo(() => storyContinuity(draft), [draft]);
  const [limit, setLimit] = useState(20);
  const button = (point: StoryPoint) => (
    <button
      type="button"
      className="block min-h-9 w-full rounded border border-white/10 p-2 text-left [overflow-wrap:anywhere]"
      onClick={() => locate(point.line)}
    >
      <span className="block text-amber-200">
        {uiText("第")} {point.scene} {uiText("场 · 镜")} {point.shot} {uiText("· 第")} {point.line} {uiText("行")}
      </span>
      {point.place} · {point.detail}
    </button>
  );
  return (
    <details className="cinema-card min-w-0 p-3 text-xs leading-relaxed">
      <summary className="cursor-pointer text-sm">{uiText("剧本连戏检查 ·")} {report.findings.length} {uiText("处待核对")}</summary>
      <p className="mt-2">
        {uiText("识别了")} {report.actions} {uiText("段动作中的")} {report.matched}{' '}
        {uiText("段。只根据明确中文动作和连续场次提示，不自动修改。点证据可回到原文。")}
      </p>
      <p className="mt-1 opacity-80">
        {uiText("示例「△ 林海拿起钥匙」「△ 林海把钥匙交给阿南」「△ 阿南放下钥匙」。场景可标「车站 · 下午 · 接上场」。")}
      </p>
      {!report.findings.length && (
        <p className="mt-2">{uiText("已识别的内容中未发现冲突。未识别的动作、别名与画外音请人工核对。")}</p>
      )}
      <ol className="max-h-96 overflow-y-auto">
        {report.findings.slice(0, limit).map((finding, index) => (
          <li key={index} className="mt-3 space-y-1 border-t border-white/10 pt-2">
            <strong>
              {finding.kind} · {finding.message}
            </strong>
            {button(finding.previous)}
            {button(finding.current)}
          </li>
        ))}
      </ol>
      {limit < report.findings.length && (
        <button type="button" className="my-2 underline" onClick={() => setLimit((n) => n + 20)}>
          {uiText("继续查看")}
        </button>
      )}
    </details>
  );
}
