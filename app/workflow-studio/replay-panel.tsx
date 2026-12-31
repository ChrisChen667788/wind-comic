import { useState } from 'react';
import { topoSort } from '@/lib/agent-workflow-core';
import { executionGraph, planReplay, type ReplayBasis, type StudioMode } from '@/lib/workflow-replay';
import type { WorkflowGraph } from '@/lib/agent-workflow-core';

export interface StudioRecord extends ReplayBasis {
  id: string;
  mode: StudioMode;
  idea: string;
  failed: string[];
  seconds: number;
  rate: number;
}
export interface ReplayRequest {
  from: string;
  targets: string[];
  expected: string[];
}

export function ReplayPanel({ graph, record, idea, run }: {
  graph: WorkflowGraph;
  record: StudioRecord;
  idea: string;
  run: (mode: StudioMode, request: ReplayRequest) => void;
}) {
  const unchanged = JSON.stringify(record.graph) === JSON.stringify(graph);
  const [selected, setSelected] = useState<string[]>([]);
  const targets = selected.filter(id => graph.nodes.some(n => n.id === id));
  const { mode, seconds, rate } = record;
  const active = executionGraph(graph, mode);
  const plan = planReplay(graph, mode, record, targets);
  const order = active && topoSort(active);
  const price = mode === 'dry-run' ? '试跑 ¥0'
    : plan?.run.includes('video') && seconds > 0
      ? `视频按上次 ${seconds} 秒 × ¥${rate}/秒估算约 ¥${(seconds * rate).toFixed(2)}，时长或引擎变化会影响费用。其他步骤另计。`
      : '实际调用可能收费，模型和用量未确定，暂无法估价。';
  if (idea !== record.idea || !order?.ok) return <p className="mb-4 text-sm text-amber-300">
    {idea !== record.idea ? '创意已变更。还原输入或重新运行后才能复用。' : '请检查连线。真实运行仅标准流程可复用。'}
  </p>;
  return <section aria-label="局部重跑" className="mb-5 rounded-xl border border-indigo-400/30 bg-indigo-400/5 p-4 text-xs">
    <h2 className="font-semibold text-sm mb-2">局部重跑 · {mode === 'real' ? '真实运行' : '试跑'}</h2>
    <p className="text-white/75 leading-5">勾选要重新生成的步骤或最终目标。自动补齐有变化的上游，未选下游等待更新。服务端最多保留 15 分钟。</p>
    {mode === 'real' && <p className="text-white/75">角色设计先读取风格，场景设计再读取角色参考。</p>}
    {record.failed.length > 0 && <div className="my-3 rounded-lg bg-rose-400/10 p-3 text-rose-200">
      <p>已保留 {record.available.length} 个可用结果。失败步骤为 {record.failed.map(id => record.graph.nodes.find(n => n.id === id)?.label || id).join('、')}。</p>
      {unchanged ? <button className="mt-2 underline underline-offset-4" onClick={() => setSelected(record.failed)}>
        仅选中失败步骤
      </button> : <p>流程已修改，请重新选择目标并检查上游。</p>}
    </div>}
    <div className="flex flex-wrap items-center gap-2 my-3">
      {order.levels.map((ids, i) => <div key={i} className="flex flex-wrap gap-1 items-center">
        {i > 0 && <span aria-hidden="true" className="text-white/50">→</span>}
        {ids.map(id => {
          const node = graph.nodes.find(n => n.id === id)!;
          const action = plan?.run.includes(id) ? '重算' : plan?.reuse.includes(id) ? '复用'
            : plan?.stale.includes(id) ? '待更新' : record.failed.includes(id) ? '失败' : record.available.includes(id) ? '保留' : '无结果';
          const color = action === '重算' ? 'bg-amber-400/10 border-amber-400/50 text-amber-200'
            : action === '复用' ? 'bg-emerald-400/10 border-emerald-400/40 text-emerald-200' : 'border-white/15 text-white/70';
          return <label key={id} className={`cursor-pointer rounded-lg border px-2 py-2 break-all ${color}`}>
            <input type="checkbox" aria-label={`选择 ${node.label} (${id})`} checked={targets.includes(id)}
              onChange={e => setSelected(e.target.checked ? [...targets, id] : targets.filter(x => x !== id))} />
            {' '}{node.label || id} · {action}
          </label>;
        })}
      </div>)}
    </div>
    {plan && <div className="flex flex-wrap items-center justify-between gap-3">
      <p aria-live="polite">重算 {plan.run.length} 步，复用 {plan.reuse.length} 步 · {price}</p>
      <button className="cinema-btn cinema-btn-primary !text-xs" onClick={() =>
        run(mode, { from: record.id, targets, expected: plan.run })}>
        {mode === 'real' ? '确认付费重跑' : '仅试跑所选步骤'}
      </button>
    </div>}
  </section>;
}
