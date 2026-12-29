import type { GlbStats } from './glb';
import { guessRealSize, measureAxis, scaleSize, type ModelCategory } from './stage-models';
import { fitToSize } from './stage-props';

export const modelUnits = { auto: '按分类估算', m: '米', cm: '厘米', mm: '毫米' };
export type ModelUnit = keyof typeof modelUnits;
export function isModelUnit(value: unknown): value is ModelUnit {
  return typeof value === 'string' && Object.hasOwn(modelUnits, value);
}
// Use the same limits for the import preview, metadata editor and saved scene.
export function resizeModel(size: ReturnType<typeof scaleSize>, measureM: number) {
  if (!Number.isFinite(measureM) || measureM < 0.01 || measureM > 300) return;
  const axis = measureAxis(size);
  if (!(size[axis] > 0)) return;
  const next = scaleSize(size, measureM / size[axis]);
  if (Object.values(next).every((n) => Number.isFinite(n) && n >= 0 && n <= 300)) return next;
}

export function calibrateModel(
  { min, max }: Pick<GlbStats, 'min' | 'max'>,
  category: ModelCategory,
  unit: ModelUnit = 'auto',
  measureM?: number,
) {
  const raw = { w: max[0] - min[0], h: max[1] - min[1], d: max[2] - min[2] };
  const initial =
    unit === 'auto' ? guessRealSize(raw, category) : scaleSize(raw, { m: 1, cm: 0.01, mm: 0.001 }[unit]);
  const size = measureM === undefined ? initial : resizeModel(initial, measureM);
  if (!size) return;
  const longest = Math.max(size.w, size.h, size.d);
  if (!Number.isFinite(longest) || longest > 300 || longest <= 0 || Object.values(size).some((n) => n < 0))
    return;
  const { origin, scale } = fitToSize(min, max, size);
  return { size, raw, origin, scale };
}
