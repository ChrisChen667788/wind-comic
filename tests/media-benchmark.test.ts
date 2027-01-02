import { expect, it } from 'vitest';
import { mediaSummary, mediaPage, phases, type Measurements } from '../scripts/creator-benchmark/media-stats';
function fixture(): Measurements {
  return {
    protocol: {
      version: 1,
      station: 5,
      node: '22.1.1',
      sharp: '0.35.6',
      machine: 'a'.repeat(64),
      script: 'b'.repeat(64),
      rounds: 5,
      projects: 5,
      shots: 15,
    },
    attempts: Array.from({ length: 5 }, (_, i) =>
      phases.map((phase) => ({
        phase,
        round: i + 1,
        try: 1 as const,
        micros: phase === 'hit' ? 2000 : 100000,
        completed: 5,
        error: null,
        providerCalls: 0 as const,
        providerCents: 0 as const,
      })),
    ).flat(),
  };
}
it('separates cold and hit throughput without extrapolating high percentiles', () => {
  const a = mediaSummary(fixture());
  expect(a[0]).toMatchObject({
    delivered: 25,
    medianMs: 100,
    projectsPerSecond: 50,
    totalMs: 500,
    change: null,
  });
  expect(a[1]).toMatchObject({
    delivered: 25,
    medianMs: 2,
    projectsPerSecond: 2500,
    providerCalls: 0,
    providerCents: 0,
  });
  expect(JSON.stringify(a)).not.toMatch(/p95|p99/i);
});
it('includes retries and failed work in time without duplicating delivered projects', () => {
  const run = fixture();
  for (let i = 4; i >= 0; i -= 2) {
    const row = run.attempts[i];
    run.attempts.splice(i, 1, { ...row, error: 'render', completed: 2 }, { ...row, try: 2 });
  }
  const r = mediaSummary(run, fixture())[0];
  expect(r).toMatchObject({
    retries: 3,
    failedAttempts: 3,
    failedRounds: 0,
    totalMs: 800,
    medianMs: 200,
    delivered: 25,
    projectsPerSecond: 31.25,
    change: { medianMs: 100, retries: 3 },
  });
});
it('distinguishes a missing worker and an unavailable cache from a fast hit', () => {
  const run = fixture();
  for (const row of run.attempts) {
    row.completed = 0;
    row.error = row.phase === 'cold' ? 'worker' : 'not-ready';
    if (row.phase === 'hit') row.micros = 0;
  }
  const r = mediaSummary(run);
  expect(r[0]).toMatchObject({ successes: 0, medianMs: null, projectsPerSecond: 0, failedAttempts: 5 });
  expect(r[1]).toMatchObject({
    successes: 0,
    medianMs: null,
    projectsPerSecond: null,
    unavailable: 5,
    failedAttempts: 0,
  });
});
it('does not imply that a permanently failed cached batch was delivered', () => {
  const run = fixture(),
    hit = run.attempts[1];
  run.attempts.splice(
    1,
    1,
    { ...hit, completed: 1, error: 'cache' },
    { ...hit, try: 2, completed: 4, error: 'cache' },
  );
  expect(mediaSummary(run)[1]).toMatchObject({
    delivered: 20,
    failedRounds: 1,
    retries: 1,
    failedAttempts: 2,
    totalMs: 12,
  });
});
it.each(['station', 'node', 'machine', 'script', 'rounds', 'sharp', 'projects'])(
  'blocks changing %s between runs',
  (key) => {
    const run = fixture();
    Object.assign(run.protocol, {
      [key]: key === 'station' ? 2 : key === 'node' || key === 'sharp' ? '1.0.0' : '0'.repeat(64),
    });
    expect(() => mediaSummary(fixture(), run)).toThrow();
  },
);
it.each([
  { try: 2 },
  { round: 3 },
  { phase: 'hit' },
  { micros: NaN },
  { micros: -1 },
  { micros: 0 },
  { error: 'cache' },
  { completed: 4 },
  { providerCents: 1 },
  { providerCalls: 1 },
])('blocks impossible or paid rows %#', (obj) => {
  const run = fixture();
  Object.assign(run.attempts[0], obj);
  expect(() => mediaSummary(run)).toThrow();
});
it('rejects missing or duplicate samples', () => {
  const run = fixture();
  run.attempts.pop();
  expect(() => mediaSummary(run)).toThrow();
  run.attempts.push(run.attempts[0]);
  expect(() => mediaSummary(run)).toThrow();
});
it('rebuilds the comparison from primitives without reflecting extra inputs', () => {
  const old = fixture();
  Object.assign(old, { summary: [{ delivered: 9900 }], other: '<script>hidden</script>' });
  const html = mediaPage(fixture(), old);
  expect(html).toContain('较基线耗时变化');
  expect(html).not.toMatch(/hidden|9900|<script>/);
});
