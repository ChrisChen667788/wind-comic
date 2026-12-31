import { expect, it, vi } from 'vitest';
import { defaultWorkflow } from '@/lib/agent-workflow-core';
import { beginStudioRun, recoverStudioRun } from '@/lib/workflow-checkpoints';
import { executeWorkflow } from '@/lib/workflow-engine';
import '@/lib/workflow-builtins';

const graph = defaultWorkflow();
const scope = { owner: 'creator', graph, input: { idea: '雪夜' }, mode: 'dry-run' as const };

it('retrieves an interrupted run without re-executing, then only retries the failed step', async () => {
  const attempt = 'lost-first-event-1111';
  const session = beginStudioRun(scope, { graph, attempt })!;
  expect(recoverStudioRun(scope, attempt)).toEqual({ pending: true });
  expect(beginStudioRun(scope, { graph, attempt })).toBeNull();
  const started: string[] = [];
  const result = await executeWorkflow(session.graph, {
    onFailure: 'continue',
    runners: { character_designer: async () => { throw new Error('provider detail'); } },
    onStepStart: id => started.push(id),
  });
  const receipt = session.finish(result)!;
  expect(receipt.failed).toEqual(['chars']);
  expect(receipt.available.sort()).toEqual(['director', 'scenes', 'style', 'writer']);
  const state = recoverStudioRun(scope, attempt);
  expect(state).toMatchObject({ pending: false, checkpoint: { id: receipt.id, failed: ['chars'] } });
  expect(JSON.stringify(state)).not.toMatch(/provider detail|雪夜|output/);
  expect(recoverStudioRun(scope, attempt)).toEqual(state);
  expect(started).toHaveLength(5);
  const next = beginStudioRun(scope, { graph, from: receipt.id, targets: receipt.failed, expected: ['chars'] })!;
  expect(recoverStudioRun(scope, attempt)).toBeNull();
  const retry = await executeWorkflow(next.graph, { replay: next.replay, onStepStart: id => started.push(id) });
  expect(started.slice(5)).toEqual(['chars']);
  const updated = next.finish(retry)!;
  expect(updated.failed).toEqual([]);
  expect(updated.available.sort()).toEqual(['chars', 'director', 'scenes', 'style', 'writer']);
});
it('rejects forged and cross-scope lookups and graph changes', async () => {
  const attempt = 'private-lookup-123456';
  const session = beginStudioRun(scope, { graph, attempt })!;
  session.finish(await executeWorkflow(graph));
  expect(recoverStudioRun(scope, 'other')).toBeNull();
  expect(recoverStudioRun({ ...scope, graph: { ...graph, name: 'new' } }, attempt)).toBeNull();
  expect(recoverStudioRun({ ...scope, mode: 'real' }, attempt)).toBeNull();
  expect(recoverStudioRun({ ...scope, owner: 'another' }, attempt)).toBeNull();
  expect(recoverStudioRun({ ...scope, input: { idea: 'other' } }, attempt)).toBeNull();
  expect(beginStudioRun(scope, { graph, attempt: '' })).toBeNull();
});
it('a disconnect leaves successful work visible and does not launch the next layer', async () => {
  const attempt = 'partial-disconnect-11';
  const session = beginStudioRun(scope, { graph, attempt })!;
  const controller = new AbortController();
  const result = await executeWorkflow(session.graph, {
    signal: controller.signal,
    onStepDone: () => controller.abort(),
  });
  const receipt = session.finish(result)!;
  expect(receipt.available).toEqual(['director']);
  expect(result.steps.filter(step => step.status === 'skipped')).toHaveLength(8);
  expect(recoverStudioRun(scope, attempt)).toMatchObject({ checkpoint: { available: ['director'], failed: [] } });
});

it('does not restart the first request if the network delivers it again after a selective retry', async()=>{
  const attempt='already-replayed-123456';
  const session=beginStudioRun(scope,{graph,attempt})!;
  const first=session.finish(await executeWorkflow(graph))!;
  expect(beginStudioRun(scope,{graph,from:first.id,targets:['board'],expected:['board']})).not.toBeNull();
  expect(recoverStudioRun(scope,attempt)).toBeNull();
  expect(beginStudioRun(scope,{graph,attempt})).toBeNull();
  expect(beginStudioRun({...scope,input:{idea:'another input'}},{graph,attempt})).toBeNull();
  expect(beginStudioRun({...scope,owner:'another'},{graph,attempt})).not.toBeNull();
  expect(beginStudioRun(scope,{graph,attempt:'new-confirmation-123456'})).not.toBeNull();
});

it('expires the attempt and its recovery record together after fifteen minutes',()=>{
  vi.useFakeTimers();
  try {
    const attempt='temporary-attempt-123456';
    expect(beginStudioRun(scope,{graph,attempt})).not.toBeNull();
    vi.advanceTimersByTime(15*60*1000-1);
    expect(beginStudioRun(scope,{graph,attempt})).toBeNull();
    vi.advanceTimersByTime(1);
    expect(recoverStudioRun(scope,attempt)).toBeNull();
    expect(beginStudioRun(scope,{graph,attempt})).not.toBeNull();
    vi.advanceTimersByTime(15*60*1000);
  } finally {
    vi.useRealTimers();
  }
});
