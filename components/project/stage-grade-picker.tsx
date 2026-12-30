'use client';
import { useId, useState } from 'react';
import { getToken } from '@/lib/auth';
import { loadList } from '@/lib/load-list';
import { MODEL_GRADES, type StageModel } from '@/lib/stage-models';
import { gradeOptions, switchPropGrade } from '@/lib/stage-grade';
import type { StageProp, StageModelRef } from '@/lib/stage-props';
import { poseOf, type StageActor } from '@/lib/stage-blocking';

export function StageGradePicker({
  props,
  propLocked,
  actors,
  onChange,
  onStandIn,
}: {
  props: StageProp[];
  propLocked?: (p: StageProp) => boolean;
  actors: StageActor[];
  onChange: (props: StageProp[]) => void;
  onStandIn: (id: string, m: StageModel | null) => void;
}) {
  const hintId = useId();
  const [models, setModels] = useState<StageModel[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const targets: {
    id: string;
    label: string;
    ref: StageModelRef;
    category: StageModel['category'];
    actor: boolean;
    pose?: string;
  }[] = [
    ...props.map((p) => ({ id: p.id, label: p.name, ref: p, category: p.category, actor: false })),
    ...actors.flatMap((a) =>
      a.standIn
        ? [
            {
              id: a.id,
              label: a.name || a.id,
              ref: a.standIn,
              category: 'character' as const,
              actor: true,
              pose: poseOf(a)?.cn,
            },
          ]
        : [],
    ),
  ].filter((t) => !t.ref.modelId.startsWith('builtin:'));
  if (!targets.length) return null;
  async function refresh() {
    setBusy(true);
    setError('');
    setModels(undefined);
    try {
      const token = getToken();
      const r = await loadList<StageModel>('/api/stage-models', {
        init: { cache: 'no-store', headers: token ? { Authorization: 'Bearer ' + token } : {} },
        pick: (b) => (b as { models?: unknown })?.models,
      });
      if (!r.ok) throw new Error();
      setModels(r.items);
    } catch {
      setError('素材库读取失败，已保留当前模型。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="min-w-0 space-y-2 rounded border border-[var(--cinema-border)] p-2 text-xs"
      onToggle={(e) => {
        if (e.currentTarget.open && !busy) void refresh();
      }}
    >
      <summary className="cursor-pointer">切换模型档位</summary>
      <p>仅替换本镜模型，保留位置、朝向和缩放。使用新模型的标定尺寸和正面修正，不生成或扣费。</p>
      {busy && <p role="status">读取模型组…</p>}
      {error && (
        <button type="button" onClick={() => void refresh()} className="underline">
          {error}重试
        </button>
      )}
      {models &&
        targets.map((t, index) => {
          const hint = t.pose ? hintId + index : undefined;
          const options = gradeOptions(models, t.ref, t.category);
          const title = t.label + ' · ' + t.id;
          return (
            <div key={(t.actor ? 'actor-' : 'prop-') + t.id} className="min-w-0 break-words">
              {options.length < 2 ? (
                <p>{title} 暂无可切换档位。请在素材库为同类模型填写相同组名。</p>
              ) : (
                <label className="block min-w-0">
                  {title} · {options.find((m) => m.modelGroup)?.modelGroup}
                  <select
                    aria-describedby={hint}
                    aria-label={title + ' 的档位'}
                    className="block w-full min-w-0 rounded bg-zinc-900 p-2 text-white"
                    disabled={!t.actor && props.some(p => p.id === t.id && propLocked?.(p))}
                    value={t.ref.modelId}
                    onChange={(e) => {
                      const model = options.find((m) => m.id === e.target.value);
                      if (!model || model.id === t.ref.modelId) return;
                      if (t.actor) onStandIn(t.id, model);
                      else
                        onChange(
                          props.map((p) => (p.id === t.id ? switchPropGrade(p, models, model.id) : p)),
                        );
                    }}
                  >
                    {options.map((m) => (
                      <option key={m.id} value={m.id}>
                        {MODEL_GRADES[m.grade]} · {m.name} · {m.triangles} 面
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {hint && options.length >= 2 && (
                <p id={hint} className="mt-1 opacity-80">
                  当前姿态为「{t.pose}」，画面仍显示人偶。切换档位会保留姿态，选「姿态未设」可查看模型。
                </p>
              )}
            </div>
          );
        })}
    </details>
  );
}
