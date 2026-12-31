import { describe, expect, it, vi } from 'vitest';
import { defaultWorkflow } from '@/lib/agent-workflow-core';
import { executionGraph, planReplay } from '@/lib/workflow-replay';
import { beginStudioRun } from '@/lib/workflow-checkpoints';
import { executeWorkflow } from '@/lib/workflow-engine';
import { runWorkflowReal } from '@/lib/workflow-real-runner';
import '@/lib/workflow-builtins';

const graph = defaultWorkflow();
const basis = { graph, available: graph.nodes.map(n => n.id) };
const scope = { graph, input: { idea: '日落' }, mode: 'dry-run' as const, owner: 'first' };
const start = async () => {
  const session = beginStudioRun(scope, { graph })!;
  const checkpoint = session.finish(await executeWorkflow(graph))!;
  return { graph, from: checkpoint.id, targets: ['board'], expected: ['board'] };
};

describe('studio · recompute a selection', () => {
  it('invalidates descendants but only reruns the paths to selected targets', () => {
    const next = structuredClone(graph);
    next.nodes[1].config = { temperature: 0.3 };
    expect(planReplay(next, 'dry-run', basis, ['chars'])).toEqual({
      run: ['writer', 'chars'], reuse: ['director'], stale: ['scenes', 'board', 'video', 'edit', 'producer'], untouched: ['style'],
    });
  });
  it('accounts for state dependencies and rejects ambiguous real graphs', () => {
    expect(planReplay(graph, 'real', basis, ['style', 'video'])!.run).toEqual(['style', 'chars', 'scenes', 'board', 'video']);
    const changed = structuredClone(graph);
    changed.nodes[3].dependsOn.push('style');
    expect(executionGraph(changed, 'real')).toBeNull();
    expect(planReplay(changed, 'dry-run', basis, ['board'])!.run).toEqual(['chars', 'board']);
  });
  it('rejects empty selections, missing nodes, and cycles', () => {
    expect(planReplay(graph, 'dry-run', basis, [])).toBeNull();
    expect(planReplay(graph, 'dry-run', basis, ['missing'])).toBeNull();
    const bad = structuredClone(graph);
    bad.nodes[0].dependsOn.push('producer');
    expect(planReplay(bad, 'dry-run', basis, ['board'])).toBeNull();
  });
  it('requires server-held outputs for this owner, input, graph, mode and exact plan', async () => {
    const retry = await start();
    expect(beginStudioRun({ ...scope, owner: 'second' }, retry)).toBeNull();
    expect(beginStudioRun({ ...scope, mode: 'real' }, retry)).toBeNull();
    expect(beginStudioRun({ ...scope, input: { idea: 'x' } }, retry)).toBeNull();
    expect(beginStudioRun(scope, { ...retry, expected: [] })).toBeNull();
    expect(beginStudioRun(scope, { ...retry, graph: { ...graph, name: 'changed' } })).toBeNull();
    expect(beginStudioRun(scope, { ...retry, from: '' })).toBeNull();
    const session = beginStudioRun(scope, { ...retry, ...{ outputs: { chars: 'fake' } } })!;
    expect(beginStudioRun(scope, retry)).toBeNull();
    const started: string[] = [];
    const result = await executeWorkflow(graph, { replay: session.replay, onStepStart: id => started.push(id) });
    expect(started).toEqual(['board']);
    expect(result.outputs.chars).toMatchObject({ kind: 'character_designer', dryRun: true });
    expect(result.steps.filter(s => s.reused)).toHaveLength(5);
    expect(session.finish(result)!.available.sort()).toEqual(['board', 'chars', 'director', 'scenes', 'style', 'writer']);
  });
  it('does not resurrect stale downstream nodes when chaining replays', async () => {
    const session = beginStudioRun(scope, await start())!;
    const receipt = session.finish(await executeWorkflow(graph, { replay: session.replay }))!;
    expect(beginStudioRun(scope, { graph, from: receipt.id, expected: ['edit'], targets: ['edit'] })).toBeNull();
    const next = beginStudioRun(scope, { graph, from: receipt.id, expected: ['video', 'edit'], targets: ['edit'] })!;
    expect([...next.replay!.run]).toEqual(['video', 'edit']);
  });
  it('expires snapshots and refuses oversized payloads', async () => {
    vi.useFakeTimers();
    try {
      const retry = await start();
      vi.advanceTimersByTime(16 * 60 * 1000);
      expect(beginStudioRun(scope, retry)).toBeNull();
      const session = beginStudioRun(scope, { graph })!;
      const result = await executeWorkflow(graph);
      result.steps[0].output = 'a'.repeat(2100000);
      expect(session.finish(result)).toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it('restores context into a fresh orchestrator and runs only the selected real step', async () => {
    const make = () => ({
      workflowState: (id: string) => JSON.stringify({ id }),
      restoreWorkflowState: vi.fn(),
      runDirector: vi.fn(async () => ({ plan: true })), runWriter: async () => ({ title: '日落' }),
      runStyleBibleArtist: async () => 'style', runCharacterDesigner: async () => ['actor'],
      runSceneDesigner: async () => ['park'], runStoryboardArtist: vi.fn(async () => [1, 2]),
      runVideoProducer: vi.fn(async () => [{ duration: 4 }, { duration: 5 }]),
      runEditor: async () => 'cut', runDirectorReview: async () => 'ok',
    });
    const real = { ...scope, mode: 'real' as const };
    const full = beginStudioRun(real, { graph })!;
    const first = await runWorkflowReal(full.graph, scope.input, make(), { states: full.states });
    expect(first.ok).toBe(true);
    const receipt = full.finish(first)!;
    expect(receipt.seconds).toBe(9);
    const next = beginStudioRun(real, { graph, from: receipt.id, targets: ['board'], expected: ['board'] })!;
    const runner = make();
    const result = await runWorkflowReal(next.graph, scope.input, runner, { states: next.states, replay: next.replay });
    expect(result.ok).toBe(true);
    expect(runner.restoreWorkflowState).toHaveBeenCalledWith('director', '{"id":"director"}');
    expect(runner.restoreWorkflowState).toHaveBeenCalledTimes(5);
    expect(runner.runStoryboardArtist).toHaveBeenCalledWith({ title: '日落' }, ['actor'], ['park']);
    expect(runner.runDirector).not.toHaveBeenCalled();
    expect(runner.runVideoProducer).not.toHaveBeenCalled();
  });
});
