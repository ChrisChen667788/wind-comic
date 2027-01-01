import { expect, it } from 'vitest';
import { boundaryPlan, type BoundaryChoice } from '@/lib/transition-boundary';

function plan(a: number, b: number, frames: number, choice: BoundaryChoice) {
  return boundaryPlan(
    { left: { start: 3, end: a + 3 }, right: { start: 0, end: b }, frames, choice },
    a + 3,
    b,
    '24/1',
  );
}
it('keeps a clean frame on each side and never borrows unavailable handles', () => {
  expect(plan(3, 4, 6, 'shorten')).toMatchObject({ overlap: 2, offset: 1, before: 0, after: 0, output: 5 });
  expect(plan(3, 4, 6, 'hold')).toMatchObject({ overlap: 6, offset: 1, before: 4, after: 3, output: 8 });
  expect(plan(3, 4, 6, 'cut')).toMatchObject({ overlap: 0, offset: 3, before: 0, after: 0, output: 7 });
  expect(plan(1, 1, 6, 'shorten')).toMatchObject({ overlap: 0, available: 0 });
  expect(plan(1, 1, 6, 'hold')).toMatchObject({ overlap: 6, output: 8 });
});
it('bounds integer ranges, overlap length, policy and final duration', () => {
  for (const invalid of [0, -1, 1.5, 61, Infinity, NaN]) expect(plan(3, 5, invalid, 'hold')).toBeNull();
  expect(plan(1, 0, 6, 'shorten')).toBeNull();
  expect(plan(1, 3, 6, 'unknown' as BoundaryChoice)).toBeNull();
  expect(plan(1520, 1510, 25, 'hold')).toBeNull();
  for (let a = 1; a <= 15; a++)
    for (let b = 1; b <= 15; b++)
      for (const choice of ['hold', 'shorten', 'cut'] as const) {
        const p = plan(a, b, 6, choice)!;
        expect(p.offset).toBeGreaterThanOrEqual(1);
        expect(p.output - p.offset - p.overlap).toBeGreaterThanOrEqual(1);
        expect(p.output).toBe(a + p.before + b + p.after - p.overlap);
      }
});
