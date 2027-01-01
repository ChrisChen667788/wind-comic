'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

import { useMemo, useState } from 'react';
import type { Breakdown } from '@/lib/script-intent';
import { validBriefTime } from '@/lib/creative-brief';
import { planScriptTiming, secondsLabel as label } from '@/lib/script-timing';

interface Props {
  script: Extract<Breakdown, { ok: true }>;
  seconds: number;
  briefSeconds?: string;
}

function save(plan: ReturnType<typeof planScriptTiming>) {
  const blob = new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = 'shot-timing.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function ScriptTimingPanel({ script, seconds, briefSeconds = '' }: Props) {
  const uiText = useWorkbenchText();
  const [visible, setVisible] = useState(40);
  const [target, setTarget] = useState('');
  const [closing, setClosing] = useState('');
  const goal = target || briefSeconds;
  const plan = useMemo(() => {
    if (!validBriefTime(goal) || (closing && (!/^\d{1,3}(\.\d)?$/.test(closing) || Number(closing) > 600)))
      return;
    return planScriptTiming(script, seconds, goal ? Number(goal) : undefined, Number(closing));
  }, [script, seconds, goal, closing]);
  const field = 'mt-1 block w-full min-w-0 rounded border border-white/20 bg-black/20 px-2 py-1.5 text-sm';
  return (
    <details className="cinema-card min-w-0 p-3 text-xs leading-relaxed">
      <summary className="cursor-pointer text-sm">
        {uiText("按成片时长试排")}{plan && (
          <>
            {' '}
            · {label(plan.total)}
            {plan.shortfall > 0 && ' · 超出 ' + label(plan.shortfall)}
          </>
        )}
      </summary>
      <p className="mt-2">{uiText("只调整建议剪辑时长，保留对白、停顿和片尾。不会修改原稿、生成时长或预算。")}</p>
      <div className="my-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label>
          {uiText("试排目标（秒）")}
          <input
            className={field}
            inputMode="numeric"
            maxLength={5}
            placeholder={briefSeconds ? '沿用简报 ' + briefSeconds : uiText("留空查看原时长")}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          />
        </label>
        <label>
          {uiText("另加片尾预留（秒）")}
          <input
            className={field}
            inputMode="decimal"
            maxLength={5}
            placeholder={uiText("例如 3.2")}
            value={closing}
            onChange={(e) => setClosing(e.target.value)}
          />
        </label>
      </div>
      {briefSeconds && target && (
        <button type="button" className="mb-2 underline" onClick={() => setTarget('')}>
          {uiText("恢复简报目标")} {briefSeconds} {uiText("秒")}
        </button>
      )}
      {!plan ? (
        <p role="alert">{uiText("目标请填 1 至 99999 的整数，片尾可填 0 至 600 秒，最多一位小数。")}</p>
      ) : (
        <>
          <div aria-live="polite" className="space-y-1">
            <p>
              {uiText("对白")} {label(plan.speech)} {uiText("· 停顿")} {label(plan.pause)} {uiText("· 动作")} {label(plan.action)} {uiText("· 片尾")}{' '}
              {label(plan.end)}
            </p>
            <p>
              {uiText("原排")} {label(plan.initial)} {uiText("· 最短建议")} {label(plan.minimum)} {uiText("· 可缩短")} {label(plan.reducible)}
            </p>
            {plan.target !== null && (
              <p className="text-amber-200">
                {uiText("目标")} {label(plan.target)}{uiText("，已压缩")} {label(plan.reduction)}{uiText("，试排")} {label(plan.total)}。
              </p>
            )}
            {plan.shortfall > 0 && (
              <p className="text-amber-200">
                {uiText("仍超出")} {label(plan.shortfall)}{uiText("。第")} {plan.conflicts.join('、')}{' '}
                {uiText("场超出可用时段，请调整目标或分集。")}
              </p>
            )}
            {plan.rows.some((row) => row.extend > 0) && (
              <p>{uiText("部分对白超出单镜时长，建议先拆镜或加长，再安排配音。")}</p>
            )}
            {plan.rows.some((row) => row.rough) && <p>{uiText("部分台词只能按字符粗估，需试读核对。")}</p>}
          </div>
          <ol className="my-2 max-h-56 overflow-y-auto" aria-label={uiText("逐镜时长建议")}>
            {plan.rows.slice(0, visible).map((row) => (
              <li key={row.shot} className="border-t border-white/10 py-2">
                <strong>
                  {uiText("第")} {row.scene} {uiText("场 · 镜")} {row.shot} {uiText("· 原稿第")} {row.line} {uiText("行")}
                </strong>
                <p>
                  {row.end ? uiText("片尾保留") : row.speech ? uiText("对白与停顿") : uiText("动作")} {label(row.minimum)} {uiText("· 建议")}{' '}
                  {label(row.duration)}
                </p>
                {row.spare > 0 && (
                  <p>
                    {uiText("可缩短")} {label(row.spare)}{uiText("，本次缩短")} {label(row.cut)}
                  </p>
                )}
                {row.extend > 0 && <p>{uiText("单镜还需")} {label(row.extend)}</p>}
              </li>
            ))}
          </ol>
          {plan.rows.length > visible && (
            <button type="button" className="mr-3 underline" onClick={() => setVisible((n) => n + 40)}>
              {uiText("继续查看（还有")} {plan.rows.length - visible} {uiText("镜）")}
            </button>
          )}
          <button
            type="button"
            className="rounded border border-white/20 px-2 py-1.5"
            onClick={() => save(plan)}
          >
            {uiText("下载时长表（JSON，不含台词）")}
          </button>
        </>
      )}
      <p className="mt-2 opacity-80">
        {uiText("对白按常速估计，另计标点停顿和呼吸。动作镜至少留 2 秒。用「△ 片尾：提示内容」标记的整镜保留原长。只有片尾在剧本之外时才另加预留。实际时长需用配音和成片核对。")}
      </p>
    </details>
  );
}
