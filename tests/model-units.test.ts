import { it, expect } from 'vitest';
import { boxGlb } from './helpers/make-glb';
import { readGlb } from '@/lib/glb';
import { calibrateModel, isModelUnit } from '@/lib/model-units';
import { fitToSize } from '@/lib/stage-props';

it.each([
  ['m', 1],
  ['cm', 100],
  ['mm', 1000],
] as const)('matches viewport origin and landing for translated %s input', (unit, k) => {
  const parsed = readGlb(boxGlb(2 * k, 1.8 * k, 0.4 * k, { translation: [4 * k, -2 * k, 3 * k] }));
  if (!parsed.ok) throw new Error(parsed.error);
  const { mesh } = parsed;
  const preview = calibrateModel(mesh, 'prop', unit)!;
  expect(preview.size).toEqual({ w: 2, h: 1.8, d: 0.4 });
  const viewport = fitToSize(mesh.min, mesh.max, preview.size);
  expect(viewport.origin).toEqual([4 * k, -2 * k, 3 * k]);
  expect(viewport.scale).toBeCloseTo(1 / k, 5);
  const heights = Array.from(mesh.positions)
    .filter((_, i) => i % 3 === 1)
    .map((v) => (v - viewport.origin[1]) * viewport.scale);
  expect(Math.min(...heights)).toBe(0);
  expect(Math.max(...heights)).toBeCloseTo(1.8, 5);
});
it('keeps automatic scale compatible while allowing a manual correction on ambiguous sizes', () => {
  const parsed = readGlb(boxGlb(7, 10, 1));
  if (!parsed.ok) throw new Error(parsed.error);
  expect(calibrateModel(parsed.mesh, 'prop')?.size.h).toBe(10);
  expect(calibrateModel(parsed.mesh, 'prop', 'cm')?.size.h).toBe(0.1);
  expect(calibrateModel(parsed.mesh, 'prop', 'cm', 1.5)?.size.h).toBe(1.5);
  expect(calibrateModel({ min: [0, 0, 0], max: [301, 2, 2] }, 'scene', 'm')).toBeUndefined();
  expect(isModelUnit('constructor')).toBe(false);
});
