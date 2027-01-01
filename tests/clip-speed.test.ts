import { expect, it } from 'vitest';
import { speedSchedule } from '@/lib/clip-speed';
import { speedFilters } from '@/lib/clip-speed-media';
const source = { frames: 60, rate: '30000/1001', sound: true } as const;
const plan = {
  points: [
    { frame: 0, speed: 1 },
    { frame: 12, speed: 0.5 },
    { frame: 36, speed: 2 },
  ],
  audio: 'follow',
} as const;
it('rounds cumulative output boundaries and maps audio to the same frame intervals', () => {
  const result = speedSchedule(plan, source);
  expect(result?.frames).toBe(72);
  expect(result?.steps.map(({ from, to }) => [from, to])).toEqual([
    [0, 12],
    [12, 60],
    [60, 72],
  ]);
  const filter = speedFilters(plan, source);
  expect(filter.graph).toContain('asetrate=24000');
  expect(filter.graph).toContain('asetrate=96000');
  expect(filter.graph).not.toMatch(/apad|anullsrc/);
  expect(speedFilters({ ...plan, audio: 'mute' }, source).graph).not.toContain('[0:a');
  const uneven = { audio: 'mute', points: [0, 5, 10, 15].map((frame) => ({ frame, speed: 2 })) };
  expect(speedSchedule(uneven, { ...source, frames: 20 })?.steps.map((s) => s.to)).toEqual([3, 5, 8, 10]);
});
it('rejects missing, reordered, coincident and invalid points instead of correcting them on the server', () => {
  for (const points of [
    [],
    null,
    [false],
    [{ frame: 1, speed: 1 }],
    [{ frame: 0, speed: 0 }],
    [{ frame: 0, speed: 50 }],
    [...plan.points, { frame: 62, speed: 1 }],
    [...plan.points, { frame: 36, speed: 1 }],
    [...plan.points, { frame: 38, speed: 1 }],
    [...plan.points, { frame: 39.7, speed: 1 }],
    Array.from({ length: 13 }, (_, i) => ({ frame: i * 4, speed: 1 })),
  ]) {
    expect(speedSchedule({ ...plan, points }, source)).toBeNull();
  }
  expect(speedSchedule({ ...plan, audio: 'auto' }, source)).toBeNull();
  expect(speedSchedule(plan, { ...source, sound: false })).toBeNull();
  expect(
    speedSchedule({ points: [{ frame: 0, speed: 0.5 }], audio: 'follow' }, { ...source, frames: 2400 }),
  ).toBeNull();
  const marked = { ...plan, extra: 'private', points: plan.points.map((k) => ({ ...k, ref: 'private' })) };
  expect(speedSchedule(marked, source)?.plan).toEqual(plan);
});
