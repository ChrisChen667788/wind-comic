import { expect, it, vi, afterEach } from 'vitest';
import { trials, simulateDelivery, type Trial } from '@/lib/offline-engine';
import { registerStepRunner, clearStepRunners, getStepRunner } from '@/lib/workflow-engine';
import { STEP_CATALOG, defaultWorkflow } from '@/lib/agent-workflow-core';
afterEach(() => {
  vi.unstubAllGlobals();
  clearStepRunners();
});
it.each(Object.keys(trials) as Trial[])(
  '断网重复演练 %s，九个步骤使用模拟数据和稳定的首尾点',
  async (key) => {
    const real = vi.fn().mockRejectedValue(new Error('online'));
    vi.stubGlobal('fetch', real);
    for (const kind of defaultWorkflow().nodes.map((n) => n.kind)) registerStepRunner(kind, real);
    const first = await simulateDelivery(key);
    const next = await simulateDelivery(key);
    expect(JSON.stringify(next)).toBe(JSON.stringify(first));
    expect(first.steps).toHaveLength(9);
    expect(first.simulated).toBe(true);
    expect(first.final.playable).toBe(false);
    expect(first.paidRequests).toBe(0);
    expect(first.steps.every((s) => s.simulated)).toBe(true);
    for (const s of first.steps) {
      expect(Object.keys(s.values)).toEqual(STEP_CATALOG[s.step].produces);
      expect(s.inputs).toEqual(STEP_CATALOG[s.step].consumes);
    }
    expect(first.final.timeline.map((s) => s.caption)).toEqual(trials[key].shots);
    expect(first.final.timeline.map((s) => [s.start, s.end])).toEqual([
      [0, 3],
      [3, 7],
      [7, 10],
    ]);
    expect(real).not.toHaveBeenCalled();
    expect(getStepRunner('video_producer')).toBe(real);
  },
);
it('取消和未知场景没有降级到真实引擎的路径', async () => {
  const controller = new AbortController();
  controller.abort();
  const fallback = vi.fn();
  registerStepRunner('director', fallback);
  await expect(simulateDelivery('drama', controller.signal)).rejects.toThrow();
  await expect(simulateDelivery('__proto__' as Trial)).rejects.toThrow();
  expect(fallback).not.toHaveBeenCalled();
});
it('并行演练互不串片，修改上一份记录不污染相同示例', async () => {
  const runs = await Promise.all((Object.keys(trials) as Trial[]).map((key) => simulateDelivery(key)));
  expect(new Set(runs.map((r) => r.final.timeline[0].clip)).size).toBe(5);
  runs[0].final.timeline[0].caption = 'changed';
  expect((await simulateDelivery(runs[0].scenario)).final.timeline[0].caption).not.toBe('changed');
});
