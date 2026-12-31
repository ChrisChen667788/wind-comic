import { defaultWorkflow, topoSort, validateWorkflow, type WorkflowGraph } from './agent-workflow-core';

export type StudioMode = 'real' | 'dry-run';
export interface ReplayBasis {
  graph: WorkflowGraph;
  available: string[];
}
export interface ReplayPlan {
  run: string[];
  reuse: string[];
  stale: string[];
  untouched: string[];
}

// Real steps also consult the orchestrator. Only the standard graph has a
// known read/write contract. Never silently treat an arbitrary real DAG as pure.
const standard = defaultWorkflow().nodes;
export function executionGraph(graph: WorkflowGraph, mode: StudioMode): WorkflowGraph | null {
  if (!validateWorkflow(graph).valid || graph.nodes.length > 128) return null;
  if (mode === 'dry-run') return graph;
  if (graph.nodes.length !== standard.length || !standard.every(ref => {
    const node = graph.nodes.find(n => n.id === ref.id);
    return node?.kind === ref.kind && JSON.stringify(node.dependsOn) === JSON.stringify(ref.dependsOn);
  })) return null;
  return { ...graph, nodes: graph.nodes.map(n => {
    // Character art reads the style anchor, scene design reads character refs.
    const extra = n.id === 'chars' ? 'style' : n.id === 'scenes' ? 'chars' : null;
    return extra ? { ...n, dependsOn: [...n.dependsOn, extra] } : n;
  }) };
}

/** Re-evaluated on the server. A forced node invalidates its entire downstream
 * closure, but only the chosen targets and their dirty prerequisites run. */
export function planReplay(graph: WorkflowGraph, mode: StudioMode, basis: ReplayBasis, targets: string[]): ReplayPlan | null {
  const active = executionGraph(graph, mode);
  const old = executionGraph(basis.graph, mode);
  if (!active || !old || graph.id !== old.id || !Array.isArray(targets) || !targets.length) return null;
  const order = topoSort(active);
  if (!order.ok) return null;
  const nodes = new Map(active.nodes.map(n => [n.id, n]));
  if (targets.length > nodes.size || targets.some(id => !nodes.has(id))) return null;
  const ids = order.levels.flat();
  const needed = new Set(targets);
  const dirty = new Set(targets);
  for (const id of ids) {
    const node = nodes.get(id)!;
    if (!basis.available.includes(id) || node.dependsOn.some(up => dirty.has(up))
        || JSON.stringify(node) !== JSON.stringify(old.nodes.find(n => n.id === id))) dirty.add(id);
  }
  for (const id of [...ids].reverse()) {
    if (needed.has(id)) for (const dep of nodes.get(id)!.dependsOn) needed.add(dep);
  }
  return {
    run: ids.filter(id => needed.has(id) && dirty.has(id)),
    reuse: ids.filter(id => needed.has(id) && !dirty.has(id)),
    stale: ids.filter(id => !needed.has(id) && dirty.has(id)),
    untouched: ids.filter(id => !needed.has(id) && !dirty.has(id)),
  };
}
