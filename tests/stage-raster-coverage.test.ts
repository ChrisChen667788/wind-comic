import { expect, it } from 'vitest';
import { cameraFrame } from '@/lib/stage-lens';
import { RasterBuffer, rasterizeMesh } from '@/lib/stage-raster';

const camera = cameraFrame({ x: 0, z: 0, yawDeg: 0, heightM: 30 }, '16:9');
const placement = { x: 0, z: 5, yawDeg: 180, ref: { size: { w: 100, h: 130, d: 6 } } };
const face = (z: number) => [-50, -50, z, 50, -50, z, 0, 80, z];
const mesh = (faces: number[][]) => ({
  min: [-50, -50, -6], max: [50, 80, 0], positions: new Float32Array(faces.flat()),
});

function compare(faces: number[][]) {
  // An individual draw cannot use a bound left by a previous draw.
  const batch = new RasterBuffer(64, 36), individual = new RasterBuffer(64, 36);
  rasterizeMesh(batch, mesh(faces), placement, camera, 7);
  for (const f of faces) rasterizeMesh(individual, mesh([f]), placement, camera, 7);
  expect(batch.budget).toBe(individual.budget);
  expect(batch.z).toEqual(individual.z);
  expect(batch.normal).toEqual(individual.normal);
  expect(batch.object).toEqual(individual.object);
  return batch;
}

it('keeps nearer, intersecting and coplanar faces after full coverage, charging hidden faces too', () => {
  const crossing = [-50, -50, 0, 50, -50, -6, 0, 80, -3];
  const mixed = compare([face(-3), crossing, face(-6)]);
  expect(mixed.z.some(z => z < 5)).toBe(true);
  expect(mixed.z.some(z => z === 5)).toBe(true);
  const result = compare([face(-3), face(-5), face(-3), crossing, face(-4), face(-1), face(-6)]);
  expect(result.z.every(z => z === 3)).toBe(true);
  expect(result.object.every(id => id === 7)).toBe(true);
  expect(result.budget).toBe(200_000_000 - 7 * 64 * 36);
});

it('keeps the background visible through an incomplete foreground and resets after a buffer clear', () => {
  const half = [-50, -50, 0, 50, -50, 0, -50, 10, 0];
  const result = compare([half, face(-6)]);
  expect(new Set(result.z)).toEqual(new Set([2, 8]));
  result.z.fill(Infinity);
  rasterizeMesh(result, mesh([face(-5)]), placement, camera, 4);
  expect(result.z.every(z => z === 7)).toBe(true);
  expect(result.object.every(id => id === 4)).toBe(true);
});
