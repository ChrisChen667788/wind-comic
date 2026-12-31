import { videoRatePerSec } from './budget-estimate';
import { randomUUID } from 'node:crypto';
import type { WorkflowGraph } from './agent-workflow-core';
import type { ExecuteResult, ReplaySteps } from './workflow-engine';
import { executionGraph, planReplay, type StudioMode } from './workflow-replay';

type RecordData = {
  graph: WorkflowGraph;
  available: string[];
  outputs: [string, unknown][];
  states: [string, string][];
};
type Scope = { owner: string; graph: WorkflowGraph; mode: StudioMode; input: Record<string, unknown> };
type Entry = { scope: string; json?: string; expires: number; timer: ReturnType<typeof setTimeout> };
const records = new Map<string, Entry>();
const ttl = 15 * 60 * 1000;
function drop(id: string) {
  const e = records.get(id);
  if (e) clearTimeout(e.timer);
  records.delete(id);
}

// Per-process and short-lived. No graph outputs, API clients or credentials go
// into browser storage. Never issue a full run as a fallback for a lost record.
export function beginStudioRun({ owner, graph, mode, input }: Scope, request: {
  graph?: unknown; from?: string; targets?: string[]; expected?: string[];
}) {
  if (!request || JSON.stringify(graph) !== JSON.stringify(request.graph) || input.projectId
      || Object.keys(input).some(key => key !== 'idea') || typeof input.idea !== 'string'
      || input.idea.length > 100000) return null;
  const active = executionGraph(graph, mode);
  if (!active) return null;
  const scope = JSON.stringify([owner, graph.id, mode, input.idea]);
  let replay: ReplaySteps | undefined;
  const states = new Map<string, string>();
  const outputs = new Map<string, unknown>();
  if (request.from !== undefined || request.targets !== undefined || request.expected !== undefined) {
    const entry = records.get(request.from ?? '');
    if (!entry?.json || entry.expires <= Date.now() || entry.scope !== scope) return null;
    const old: RecordData = JSON.parse(entry.json);
    const plan = planReplay(graph, mode, old, request.targets ?? []);
    if (!plan || JSON.stringify(plan.run) !== JSON.stringify(request.expected)) return null;
    const keep = new Set([...plan.reuse, ...plan.untouched]);
    for (const [id, output] of old.outputs) if (keep.has(id)) outputs.set(id, output);
    for (const [id, state] of old.states) if (keep.has(id)) states.set(id, state);
    if (plan.reuse.some(id => !outputs.has(id) || (mode === 'real' && !states.has(id)))) return null;
    replay = { run: new Set(plan.run), reuse: new Map(plan.reuse.map(id => [id, outputs.get(id)])) };
    // Single-use predecessor. Two confirmations cannot spend against one preview.
    drop(request.from!);
  }
  if (records.size >= 32) {
    const oldest = [...records].find(([, value]) => value.json);
    if (!oldest) return null;
    drop(oldest[0]);
  }
  const id = randomUUID();
  const timer = setTimeout(() => drop(id), ttl);
  timer.unref?.();
  const entry: Entry = { scope, timer, expires: Date.now() + ttl };
  records.set(id, entry);
  return {
    graph: active, replay, states, id,
    finish(result: ExecuteResult) {
      if (!records.has(id)) return null;
      for (const step of result.steps) {
        if (step.status === 'done' && step.output !== undefined && (mode !== 'real' || states.has(step.nodeId))) {
          outputs.set(step.nodeId, step.output);
        }
      }
      const available = [...outputs.keys()];
      const data: RecordData = { graph, available, states: [...states], outputs: [...outputs] };
      const json = JSON.stringify(data);
      if (Buffer.byteLength(json) > 2 * 1024 * 1024) { drop(id); return null; }
      entry.json = json;
      const clips = outputs.get('video');
      const seconds = mode === 'real' && Array.isArray(clips) && clips.length && clips.every(
        clip => Number.isFinite(clip?.duration) && clip.duration > 0,
      ) ? clips.reduce((sum, clip) => sum + clip.duration, 0) : 0;
      return { id, available, seconds, rate: mode === 'real' ? videoRatePerSec() : 0 };
    },
  };
}
