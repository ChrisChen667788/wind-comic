// Timing samples are local. Whitelist fields so a comparison cannot copy a path,
// URL, workspace text, screenshot or arbitrary error message into a report.
export const pathNames = {
  resume: '返回第 4 集第 7 镜',
  grid: '千镜分镜定位末镜',
  inspector: '键盘开关检查器',
  stage: '微调后撤销',
  translation: '断网译句冲突核对',
} as const;
export type CreatorPath = keyof typeof pathNames;
export const creatorPaths = Object.keys(pathNames) as CreatorPath[];
const codes = ['timeout', 'wrong-result', 'unexpected-request', 'page-error'] as const;
export type SampleError = (typeof codes)[number];
export type Sample = {
  path: CreatorPath;
  round: number;
  steps: number;
  waitMs: number;
  errors: SampleError[];
};
export type Conditions = {
  station: number;
  system: string;
  arch: string;
  cores: number;
  browser: string;
  width: number;
  height: number;
  count: number;
  cache: 'new-context';
  fixture: 'creator-v1';
  rounds: number;
};
export type Run = { conditions: Conditions; samples: Sample[] };
const quantity = (n: unknown, max: number) => Number.isSafeInteger(n) && Number(n) > 0 && Number(n) <= max;
function validate(run: Run) {
  const c = run?.conditions;
  if (
    !c ||
    !quantity(c.station, 9999) ||
    !quantity(c.rounds, 10) ||
    c.cache !== 'new-context' ||
    c.fixture !== 'creator-v1' ||
    c.count !== 1000 ||
    !quantity(c.width, 8192) ||
    !quantity(c.height, 8192) ||
    !quantity(c.cores, 4096) ||
    [c.system, c.arch, c.browser].some((v) => typeof v !== 'string' || !v.length || v.length > 64) ||
    !Array.isArray(run.samples) ||
    run.samples.length !== creatorPaths.length * c.rounds
  )
    throw Error('基准条件或记录数量不完整');
  const seen = new Set<string>();
  for (const row of run.samples) {
    const key = row?.round + '/' + row?.path;
    if (
      !row ||
      !creatorPaths.includes(row.path) ||
      !quantity(row.round, c.rounds) ||
      seen.has(key) ||
      !Number.isSafeInteger(row.waitMs) ||
      row.waitMs < 0 ||
      row.waitMs > 3600000 ||
      !Number.isSafeInteger(row.steps) ||
      row.steps < 0 ||
      row.steps > 100 ||
      !Array.isArray(row.errors) ||
      (!row.errors.length && !row.steps) ||
      !row.errors.every((e) => codes.includes(e))
    )
      throw Error('样本重复或字段无效');
    seen.add(key);
  }
}
function median(xs: number[]) {
  if (!xs.length) return null;
  xs.sort((a, b) => a - b);
  const middle = Math.floor(xs.length / 2);
  return (xs[middle] + xs[Math.floor((xs.length - 1) / 2)]) / 2;
}
export function summarize(run: Run, prior?: Run) {
  validate(run);
  if (prior !== undefined) {
    validate(prior);
    for (const key of [
      'station',
      'system',
      'arch',
      'cores',
      'browser',
      'width',
      'height',
      'count',
      'cache',
      'fixture',
      'rounds',
    ] as const)
      if (run.conditions[key] !== prior.conditions[key]) throw Error('基准条件不同，不能比较');
  }
  function outcomes(input: Run, path: CreatorPath) {
    const group = input.samples.filter((s) => s.path === path);
    const good = group.filter((s) => !s.errors.length);
    return {
      completed: good.length,
      failed: group.length - good.length,
      steps: median(good.map((s) => s.steps)),
      waitMs: median(good.map((s) => s.waitMs)),
    };
  }
  const delta = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);
  return {
    tasks: creatorPaths.map((path) => {
      const now = outcomes(run, path),
        before = prior && outcomes(prior, path);
      return {
        path,
        ...now,
        delta: before
          ? {
              steps: delta(now.steps, before.steps),
              waitMs: delta(now.waitMs, before.waitMs),
              failed: now.failed - before.failed,
            }
          : null,
      };
    }),
    failures: run.samples
      .filter((s) => s.errors.length)
      .map(({ path, round, steps, waitMs, errors }) => ({ path, round, steps, waitMs, errors: [...errors] })),
  };
}
