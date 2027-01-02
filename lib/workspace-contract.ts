import { nanoid } from 'nanoid';
import {
  STEP_CATALOG,
  topoSort,
  defaultWorkflow,
  type WorkflowGraph,
  type StepKind,
} from './agent-workflow-core';
import { executionGraph } from './workflow-replay';

export const maxWorkspaceSize = 256 * 1024;
const format = 'wind-comic-workspace';
type Step = {
  kind: StepKind;
  dependsOn: number[];
  inputs: string[];
  outputs: string[];
  adapter: 'studio-v1';
};
export interface WorkspacePackage {
  format: typeof format;
  version: 1;
  steps: Step[];
}
export type WorkspaceCheck = {
  legacy: boolean;
  dropped: boolean;
  steps: Step[];
  issues: string[];
  upgrade: WorkspacePackage | null;
  replay: boolean;
};
function ensure(v: unknown): asserts v {
  if (!v) throw Error('invalid_workspace');
}
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const known = (value: unknown): value is StepKind =>
  typeof value === 'string' && Object.hasOwn(STEP_CATALOG, value);
function step(kind: StepKind, dependsOn: number[]): Step {
  const caps = STEP_CATALOG[kind];
  return { kind, dependsOn, adapter: 'studio-v1', inputs: [...caps.consumes], outputs: [...caps.produces] };
}
function structural(steps: Step[], id: string): WorkflowGraph {
  const defaults = defaultWorkflow().nodes;
  const byKind = new Map(defaults.map((n) => [n.kind, n.id]));
  const sameSet =
    steps.length === defaults.length &&
    new Set(steps.map((s) => s.kind)).size === steps.length &&
    steps.every((s) => byKind.has(s.kind));
  const ids = steps.map((s, index) => (sameSet ? byKind.get(s.kind)! : 'step_' + (index + 1)));
  return {
    id,
    name: '工作区副本',
    nodes: steps.map((s, i) => ({
      id: ids[i],
      kind: s.kind,
      label: STEP_CATALOG[s.kind].label,
      dependsOn: s.dependsOn.map((k) => ids[k]),
    })),
  };
}
function assess(steps: Step[], legacy: boolean, dropped: boolean, issues: string[]): WorkspaceCheck {
  const graph = structural(steps, 'preview');
  const sorted = topoSort(graph);
  if (!sorted.ok) issues.push('存在循环依赖，请先在原工作区修正连线。');
  else {
    const outputs = new Map<string, Set<string>>();
    for (const level of sorted.levels)
      for (const id of level) {
        const index = graph.nodes.findIndex((s) => s.id === id);
        const node = graph.nodes[index];
        const inputs = new Set<string>(['idea']);
        for (const other of node.dependsOn) for (const value of outputs.get(other) ?? []) inputs.add(value);
        const missing = steps[index].inputs.filter((key) => !inputs.has(key));
        if (missing.length) issues.push('第 ' + (index + 1) + ' 步缺少上游输出 ' + missing.join('、'));
        for (const value of steps[index].outputs) inputs.add(value);
        outputs.set(id, inputs);
      }
  }
  const upgrade = issues.length ? null : ({ format, version: 1, steps } as WorkspacePackage);
  return { legacy, dropped, steps, issues, upgrade, replay: !!upgrade && !!executionGraph(graph, 'real') };
}
function rejected(note: string): WorkspaceCheck {
  return { legacy: false, dropped: false, steps: [], issues: [note], upgrade: null, replay: false };
}
function read(raw: unknown): WorkspaceCheck {
  ensure(object(raw));
  const legacy = !Object.hasOwn(raw, 'format') && !Object.hasOwn(raw, 'version') && Array.isArray(raw.nodes);
  if (!legacy && (raw.format !== format || raw.version !== 1))
    return rejected('不支持此工作区版本。请在来源端导出 v1 结构，或先升级本机。');
  const list = legacy ? raw.nodes : raw.steps;
  ensure(Array.isArray(list) && list.length > 0 && list.length <= 128 && list.every(object));
  const ids = new Map<unknown, number>();
  const issues: string[] = [];
  let dropped = legacy;
  if (legacy) {
    if (Object.keys(raw).some((k) => !['id', 'name', 'nodes'].includes(k)))
      issues.push('旧版图含未识别的工作区要求，请先在原工作区核对。');
    list.forEach((n, i) => {
      ensure(typeof n.id === 'string' && !!n.id.trim() && n.id.length <= 256 && !ids.has(n.id));
      ids.set(n.id, i);
    });
  } else ensure(Object.keys(raw).length === 3);
  const steps = list.map((row, index) => {
    const prefix = '第 ' + (index + 1) + ' 步';
    if (legacy && Object.keys(row).some((k) => !['id', 'kind', 'label', 'dependsOn', 'config'].includes(k)))
      issues.push(prefix + '声明了无法迁移的附加要求。');
    const k = row.kind;
    if (!known(k) || k === 'custom') issues.push(prefix + '需要不可移植的适配器，请在来源端替换为内置步骤。');
    const deps = row.dependsOn;
    ensure(Array.isArray(deps) && deps.length < list.length && new Set(deps).size === deps.length);
    const dependsOn = deps.map((dep) => {
      const n = legacy ? ids.get(dep) : dep;
      ensure(typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < list.length && n !== index);
      return n;
    });
    const normalized = step(known(k) ? k : 'custom', dependsOn);
    if (!legacy) {
      if (Object.keys(row).length !== 5 || row.adapter !== normalized.adapter)
        issues.push(prefix + '的适配器版本或字段不受支持。');
      if (
        JSON.stringify(row.inputs) !== JSON.stringify(normalized.inputs) ||
        JSON.stringify(row.outputs) !== JSON.stringify(normalized.outputs)
      )
        issues.push(prefix + '的输入输出要求与本机不匹配。');
    } else if (row.config !== undefined) {
      dropped = true;
      if (!object(row.config) || Object.keys(row.config).length)
        issues.push(prefix + '含自定义参数。请在原工作区核对并移除后再迁移。');
    }
    return normalized;
  });
  return assess(steps, legacy, dropped, issues);
}
export function inspectWorkspace(text: string) {
  try {
    ensure(text.length <= maxWorkspaceSize && new TextEncoder().encode(text).length <= maxWorkspaceSize);
    return read(JSON.parse(text));
  } catch {
    return rejected('结构不合法、连接丢失或文件超出 256 KiB。请选择 1 至 128 步的本地工作区。');
  }
}
export function exportWorkspace(graph: WorkflowGraph): WorkspacePackage | null {
  try {
    return read({ nodes: graph.nodes }).upgrade;
  } catch {
    return null;
  }
}
export function workspaceCopy(pkg: WorkspacePackage) {
  const checked = read(pkg);
  ensure(checked.upgrade);
  return structural(checked.steps, 'wf_' + nanoid(10));
}
