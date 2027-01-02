import { expect, it } from 'vitest';
import { creatorPaths, summarize, type Run } from '@/lib/creator-benchmark';

function run(): Run {
  return {
    conditions: {
      station: 1,
      system: 'local',
      arch: 'arm64',
      cores: 8,
      browser: 'Chrome',
      width: 1280,
      height: 800,
      count: 1000,
      rounds: 3,
      cache: 'new-context',
      fixture: 'creator-v1',
    },
    samples: creatorPaths.flatMap((path) =>
      [1, 2, 3].map((round) => ({ path, round, steps: 2, waitMs: round * 100, errors: [] })),
    ),
  };
}
it('五个固定任务分别统计，失败样本保留在异常区，不拉低正常步骤和耗时中位数', () => {
  const data = run();
  data.samples[1].errors = ['timeout'];
  data.samples[1].steps = 0;
  data.samples[1].waitMs = 40000;
  Object.assign(data.samples[1], { url: 'local project name' });
  const result = summarize(data);
  expect(result.tasks).toHaveLength(5);
  expect(result.tasks[0]).toEqual({
    path: 'resume',
    completed: 2,
    failed: 1,
    steps: 2,
    waitMs: 200,
    delta: null,
  });
  expect(result.failures).toHaveLength(1);
  expect(JSON.stringify(result)).not.toContain('local project name');
});
it('同条件前后比较，全部失败时缺失的中位数不可显示成更快', () => {
  const current = run(),
    baseline = run();
  for (const s of current.samples) {
    if (s.path === 'inspector') s.errors = ['wrong-result'];
    else {
      s.steps += 1;
      s.waitMs -= 2;
    }
  }
  const result = summarize(current, baseline);
  expect(result.tasks[0].delta).toEqual({ steps: 1, waitMs: -2, failed: 0 });
  expect(result.tasks[2].delta).toEqual({ steps: null, waitMs: null, failed: 3 });
  expect(result.tasks[2].waitMs).toBeNull();
});
it.each([
  'width',
  'system',
  'station',
  'browser',
  'arch',
  'height',
  'cores',
  'cache',
  'fixture',
  'count',
  'rounds',
] as const)('不可混比条件 %s', (key) => {
  const data = run(),
    base = run();
  const value = data.conditions[key];
  Object.assign(base.conditions, { [key]: typeof value === 'number' ? value + 1 : 'different' });
  expect(() => summarize(data, base)).toThrow();
});
it('拒绝样本缺失、重复、异常数值和未经许可的错误文本', () => {
  const data = run();
  for (const patch of [
    { steps: 0 },
    { steps: 2.3 },
    { waitMs: -1 },
    { waitMs: NaN },
    { round: 2 },
    { path: 'stage' },
    { errors: ['raw details'] },
  ]) {
    const invalid = run();
    Object.assign(invalid.samples[0], patch);
    expect(() => summarize(data, invalid)).toThrow();
  }
  data.samples.pop();
  expect(() => summarize(data)).toThrow();
});
