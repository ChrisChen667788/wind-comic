import { it, expect } from 'vitest';
import {
  checkReturn,
  convertTimebase,
  legacyBounds,
  rates,
  ticksPerSecond,
  warnings,
  type EditRate,
} from '@/lib/edit-timebase';
const cut = {
  shots: [
    { shotNumber: 31, duration: 0.5 },
    { shotNumber: 3, duration: 0.5 },
  ],
  tracks: {
    subtitle: [{ startSec: 0.25, durationSec: 0.5, muted: false }],
    narration: [{ startSec: 0.5, durationSec: 0.5, muted: true }],
    bgm: [{ startSec: 0, durationSec: 1, muted: false }],
  },
};
it('reports absolute track starts, inclusive last frames and the first excluded frame', () => {
  const result = convertTimebase(legacyBounds(cut), '24/1');
  expect(result.parts.map((p) => [p.lane, p.number, p.start, p.last, p.endExclusive])).toEqual([
    ['picture', 31, 0, 11, 12],
    ['picture', 3, 12, 23, 24],
    ['subtitle', 1, 6, 17, 18],
    ['narration', 1, 12, 23, 24],
    ['bgm', 1, 0, 23, 24],
  ]);
  expect(result.parts[3].muted).toBe(true);
  expect(warnings(result)).toEqual([]);
  expect(ticksPerSecond % 44100).toBe(0);
  expect(ticksPerSecond % 48000).toBe(0);
});
it.each(Object.keys(rates) as EditRate[])(
  'rounds a tie forward at %s and retains exact adjacent cuts',
  (rate) => {
    const [n, d] = rate.split('/').map(Number);
    expect(Number.isSafeInteger(((ticksPerSecond / n) * d) / 2)).toBe(true);
    const data = legacyBounds({
      ...cut,
      shots: [
        { shotNumber: 7, duration: d / n / 2 },
        { shotNumber: 13, duration: d / n },
      ],
    });
    const { parts } = convertTimebase(data, rate);
    expect(parts[0]).toMatchObject({ start: 0, last: 0, endExclusive: 1 });
    expect(parts[1]).toMatchObject({ start: 1, last: 1, endExclusive: 2 });
  },
);
it('keeps a two-hour sequence of short shots phase-aligned through both fractional rates', () => {
  const count = 36000;
  const parts = legacyBounds({
    shots: Array.from({ length: count }, (_, i) => ({ shotNumber: i + 1, duration: 0.2 })),
    tracks: { subtitle: [], bgm: [] },
  });
  const film = convertTimebase(parts, '24000/1001');
  const video = convertTimebase(JSON.parse(JSON.stringify(film.parts)), '30000/1001');
  expect(checkReturn(film, video.rate)).toBe(video.frames);
  expect(checkReturn(video, film.rate)).toBe(film.frames);
  for (const [sheet, per] of [
    [film, 4800],
    [video, 6000],
  ] as const) {
    expect(sheet.frames).toBe(Math.round((count * per) / 1001));
    expect(
      sheet.parts.findIndex(
        (p, i) =>
          p.start !== Math.floor((i * per + 500) / 1001) ||
          p.endExclusive !== Math.floor(((i + 1) * per + 500) / 1001),
      ),
    ).toBe(-1);
    expect(sheet.frames).not.toBe(Math.round(per / 1001) * count);
  }
}, 30000);
it('reports lost subframes and overhang without clamping, padding or silently moving audio', () => {
  const parts = legacyBounds({
    ...cut,
    shots: [
      { shotNumber: 7, duration: 0.001 },
      { shotNumber: 8, duration: 0.499 },
    ],
  });
  const sheet = convertTimebase(parts, '30/1');
  expect(sheet.parts[0].last).toBeNull();
  expect(sheet.parts[1].start).toBe(0);
  expect(warnings(sheet).map((x) => x.lane)).toEqual(['picture', 'subtitle', 'narration', 'bgm']);
  expect(sheet.parts.at(-1)?.endExclusive).toBe(30);
});
it('rejects malformed time data and strips descriptive, path and media fields from the export', () => {
  const parts = legacyBounds(cut);
  for (const extra of [
    { number: 3 },
    { outTick: 0 },
    { inTick: 1 },
    { outTick: Infinity },
    { lane: '__proto__' },
    { muted: 0 },
  ])
    expect(() => convertTimebase([Object.assign({}, parts[0], extra), ...parts.slice(1)], '24/1')).toThrow();
  expect(() => convertTimebase(parts, '23.976' as EditRate)).toThrow();
  expect(() => legacyBounds({ ...cut, shots: [{ duration: NaN, shotNumber: 1 }] })).toThrow();
  const clean = convertTimebase(
    parts.map((p) => ({ ...p, label: 'personal', audioUrl: 'private' })),
    '25/1',
  );
  expect(JSON.stringify(clean)).not.toMatch(/personal|private/);
  const corrupt = structuredClone(clean);
  corrupt.parts[0].start++;
  expect(() => checkReturn(corrupt, '30/1')).toThrow();
});
