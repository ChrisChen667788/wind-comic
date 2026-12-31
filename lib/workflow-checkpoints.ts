import { videoRatePerSec } from './budget-estimate';
import { randomUUID } from 'node:crypto';
import type { WorkflowGraph } from './agent-workflow-core';
import type { ExecuteResult, ReplaySteps } from './workflow-engine';
import { executionGraph, planReplay, type StudioMode } from './workflow-replay';

type RecordData = {
  failed: string[];
  graph: WorkflowGraph;
  available: string[];
  outputs: [string, unknown][];
  states: [string, string][];
};
type Scope = { owner: string; graph: WorkflowGraph; mode: StudioMode; input: Record<string, unknown> };
type Receipt = {
  id: string; available: string[]; failed: string[]; seconds: number; rate: number;
};
type Entry = { scope: string; attempt?: string; receipt?: Receipt;
  steps?: Omit<ExecuteResult['steps'][number], 'output' | 'error'>[]; json?: string; expires: number; timer: ReturnType<typeof setTimeout> };
const records = new Map<string, Entry>();
// Keep request ids separate from reusable outputs. Consuming or evicting a checkpoint
// must not immediately make a delayed copy of the original request billable again.
const recentAttempts = new Map<string, {expires:number; timer:ReturnType<typeof setTimeout>}>();
const attemptLimit = 1024;
function rememberAttempt(key: string, expires: number) {
  const first=recentAttempts.keys().next().value;
  if (first && recentAttempts.size>=attemptLimit) {
    clearTimeout(recentAttempts.get(first)!.timer);
    recentAttempts.delete(first);
  }
  const timer=setTimeout(()=>{
    if (recentAttempts.get(key)?.timer===timer) recentAttempts.delete(key);
  },Math.max(0,expires-Date.now()));
  timer.unref?.();
  recentAttempts.set(key,{expires,timer});
}
const ttl = 15 * 60 * 1000;
function drop(id: string) {
  const e = records.get(id);
  if (e) clearTimeout(e.timer);
  records.delete(id);
}

// Lookup has no path to the engine. Even a lost first SSE event is recoverable
// by an attempt ID generated in the page before dispatch.
export function recoverStudioRun({ owner, graph, mode, input }: Scope, attempt: unknown) {
  if (!attempt || typeof attempt !== 'string' || typeof input.idea !== 'string' || input.projectId) return null;
  const scope = JSON.stringify([owner, graph.id, mode, input.idea]);
  const entry = [...records.values()].find(e => e.scope === scope && e.attempt === attempt);
  if (!entry || entry.expires <= Date.now()) return null;
  if (!entry.json || !entry.receipt) return { pending: true };
  const data: RecordData = JSON.parse(entry.json);
  if (JSON.stringify(graph) !== JSON.stringify(data.graph)) return null;
  return { pending: false, checkpoint: entry.receipt, steps: entry.steps };
}

// Per-process and short-lived. No graph outputs, API clients or credentials go
// into browser storage. Never issue a full run as a fallback for a lost record.
export function beginStudioRun({ owner, graph, mode, input }: Scope, request: {
  graph?: unknown; attempt?: string; from?: string; targets?: string[]; expected?: string[];
}) {
  if (!request || JSON.stringify(graph) !== JSON.stringify(request.graph) || input.projectId
      || Object.keys(input).some(key => key !== 'idea') || typeof input.idea !== 'string'
      || input.idea.length > 100000) return null;
  const active = executionGraph(graph, mode);
  if (!active) return null;
  const scope = JSON.stringify([owner, graph.id, mode, input.idea]);
  const { attempt } = request;
  const attemptKey = typeof attempt === 'string' ? JSON.stringify([owner, attempt]) : '';
  if (attemptKey && (recentAttempts.get(attemptKey)?.expires ?? 0) > Date.now()) return null;
  if (attempt !== undefined && (typeof attempt !== 'string' || !/^[a-zA-Z0-9_-]{20,48}$/.test(attempt)
      || [...records.values()].some(e => e.scope === scope && e.attempt === attempt))) return null;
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
  const entry: Entry = { scope, attempt, timer, expires: Date.now() + ttl };
  records.set(id, entry);
  if (attemptKey) rememberAttempt(attemptKey, entry.expires);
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
      const failed = result.steps.filter(s => s.status === 'failed').map(s => s.nodeId);
      const data: RecordData = { graph, available, failed, states: [...states], outputs: [...outputs] };
      const json = JSON.stringify(data);
      if (Buffer.byteLength(json) > 2 * 1024 * 1024) { drop(id); return null; }
      entry.json = json;
      const clips = outputs.get('video');
      const seconds = mode === 'real' && Array.isArray(clips) && clips.length && clips.every(
        clip => Number.isFinite(clip?.duration) && clip.duration > 0,
      ) ? clips.reduce((sum, clip) => sum + clip.duration, 0) : 0;
      entry.steps = result.steps.map(({ nodeId, kind, status, ms, reused }) => ({ nodeId, kind, status, ms, reused }));
      entry.receipt = { id, available, failed, seconds, rate: mode === 'real' ? videoRatePerSec() : 0 };
      return entry.receipt;
    },
  };
}
