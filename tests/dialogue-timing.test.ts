import { expect, it } from 'vitest';
import { RATE, lineCaption, monoWav, parseDelivery, readMono, renderDelivery } from '@/lib/dialogue-timing';

const original = Int16Array.from({ length: RATE }, (_, i) => (i % 2 ? 10000 : -10000));
const pause = { kind: 'pause', atMs: 250, lengthMs: 200 };
const stress = { kind: 'emphasis', atMs: 500, lengthMs: 130 };
it('keeps stress attached to the same source sample and recomputes clip subtitles after removing a gap', () => {
  const both = renderDelivery(original, [stress, pause]);
  const without = renderDelivery(original, [stress]);
  expect(both.durationMs).toBe(1200);
  expect(without.durationMs).toBe(1000);
  expect(both.pcm.length).toBe(28800);
  expect(both.pcm[24 * 730]).toBe(without.pcm[24 * 530]);
  expect(without.pcm[24 * 530]).toBeLessThan(-10000);
  expect(both.pcm.slice(24 * 250, 24 * 450).every((n) => n === 0)).toBe(true);
  expect(lineCaption('站住。', both.durationMs)).toContain('00:00:01,200');
  expect(lineCaption('站住。', without.durationMs)).toBe('1\n00:00:00,000 --> 00:00:01,000\n站住。\n');
  expect(original[24 * 530]).toBe(-10000);
});
it('uses a longer quiet onset for hesitation without inserting spoken text or losing the tail', () => {
  const plain = renderDelivery(original, [pause]);
  const hesitant = renderDelivery(original, [{ ...pause, kind: 'hesitate' }]);
  expect(plain.durationMs).toBe(hesitant.durationMs);
  expect(Math.abs(hesitant.pcm[24 * 490])).toBeLessThan(Math.abs(plain.pcm[24 * 490]));
  expect(hesitant.pcm.at(-1)).toBe(original.at(-1));
  expect(hesitant.marks[0]).toEqual({ ...pause, kind: 'hesitate' });
});
it('exports exact PCM and handles minute rollover without accidentally moving the start time', () => {
  const wav = monoWav(original);
  const view = new DataView(wav.buffer);
  expect(view.getUint32(24, true)).toBe(24000);
  expect(view.getUint32(40, true)).toBe(original.byteLength);
  const decoded = readMono(wav.subarray(44));
  expect(decoded.length).toBe(original.length);
  expect(decoded.every((n, i) => n === original[i])).toBe(true);
  expect(lineCaption('等我\n回来', 62014)).toBe('1\n00:00:00,000 --> 00:01:02,014\n等我 回来\n');
  expect(() => readMono(new Uint8Array(3))).toThrow();
});
it('rejects unsupported types, oversized edits and overlapping marks; strips extra data', () => {
  for (const marks of [
    [{ ...pause, kind: '<break/>' }],
    [pause, pause],
    [stress, { ...pause, atMs: 520 }],
    [{ ...stress, atMs: 890 }],
    [{ ...stress, atMs: -1 }],
    [{ ...pause, lengthMs: Infinity }],
    [{ ...pause, lengthMs: 42.5 }],
    Array.from({ length: 6 }, (_, i) => ({ ...pause, atMs: i * 15, lengthMs: 2000 })),
    Array(25).fill(pause),
  ]) {
    expect(() => parseDelivery(marks, RATE)).toThrow();
  }
  expect(parseDelivery([{ ...pause, text: 'never read this' }], RATE)).toEqual([pause]);
  expect(() => parseDelivery([], RATE * 61)).toThrow();
});
it('does not wrap full-scale signed samples or let deletion mutate the original recording', () => {
  const loud = Int16Array.from({ length: RATE }, (_, i) => (i % 2 ? 32767 : -32768));
  const emphasized = renderDelivery(loud, [stress]);
  expect(emphasized.pcm[24 * 580]).toBeLessThan(-32760);
  expect(emphasized.pcm[24 * 580 + 1]).toBeGreaterThan(32760);
  const reset = renderDelivery(loud, []);
  expect(reset.pcm).not.toBe(loud);
  expect(reset.pcm.every((v, i) => v === loud[i])).toBe(true);
});
