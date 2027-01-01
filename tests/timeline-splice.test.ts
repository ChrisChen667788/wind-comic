import { it, expect } from 'vitest';
import { planSplice, originalCut, editList, type Cut, type Part } from '@/lib/timeline-splice';
import { TimelineHistory } from '@/lib/timeline-history';
import { convertTimebase, legacyBounds } from '@/lib/edit-timebase';
const sheet = convertTimebase(
  legacyBounds({
    shots: [
      { shotNumber: 7, duration: 1 },
      { shotNumber: 1, duration: 2 },
      { shotNumber: 9, duration: 1 },
    ],
    tracks: {
      bgm: [{ startSec: 0, durationSec: 4, muted: false }],
      subtitle: [
        { startSec: 0.5, durationSec: 1, muted: false },
        { startSec: 2, durationSec: 1, muted: true },
      ],
      narration: [{ startSec: 1, durationSec: 2, muted: false }],
    },
  }),
  '24/1',
);
const cut = originalCut(sheet);
const edit = { mode: 'insert' as const, shot: 7, at: 36, locked: [] };
const parts = (r: Cut, lane: Part['track']) => r.parts.filter((p) => p.track === lane);
const simple = (r: Cut, lane: Part['track']) =>
  parts(r, lane).map((p) => [p.number, p.start, p.end, p.offset]);
it('moves a split remainder with its source offset and copies only the selected audio window', () => {
  const result = planSplice(cut, cut, { ...edit, locked: ['bgm'] });
  expect(result.cut.length).toBe(120);
  expect(simple(result.cut, 'picture')).toEqual([
    [7, 0, 24, 0],
    [1, 24, 36, 0],
    [7, 36, 60, 0],
    [1, 60, 96, 12],
    [9, 96, 120, 0],
  ]);
  expect(simple(result.cut, 'subtitle')).toEqual([
    [1, 12, 36, 0],
    [1, 48, 60, 0],
    [2, 72, 96, 0],
  ]);
  expect(simple(result.cut, 'narration')).toEqual([
    [1, 24, 36, 0],
    [1, 60, 96, 12],
  ]);
  expect(parts(result.cut, 'bgm')).toEqual(parts(cut, 'bgm'));
  expect(parts(result.cut, 'subtitle').at(-1)?.muted).toBe(true);
  expect(result.stats.find((r) => r.track === 'bgm')).toMatchObject({
    fixed: true,
    shifted: 0,
    added: 0,
    split: 0,
    removed: 0,
  });
});
it('overwrites without moving later cuts even when both edges fall inside a longer source', () => {
  const out = planSplice(cut, cut, { ...edit, mode: 'overwrite', locked: ['narration', 'subtitle'] }).cut;
  expect(out.length).toBe(96);
  expect(simple(out, 'picture')).toEqual([
    [7, 0, 24, 0],
    [1, 24, 36, 0],
    [7, 36, 60, 0],
    [1, 60, 72, 36],
    [9, 72, 96, 0],
  ]);
  expect(parts(out, 'subtitle')).toEqual(parts(cut, 'subtitle'));
  expect(parts(out, 'narration')).toEqual(parts(cut, 'narration'));
  expect(simple(out, 'bgm')).toEqual([
    [1, 0, 36, 0],
    [1, 36, 60, 0],
    [1, 60, 96, 60],
  ]);
  const second = planSplice(cut, out, { ...edit, at: 66 }).cut;
  expect(simple(second, 'picture').find((r) => r[1] === 90)).toEqual([1, 90, 96, 42]);
});
it('undo restores all cuts, redo reapplies the same splice and new edits drop redo', () => {
  const history = new TimelineHistory<Cut>();
  const baseline = structuredClone(cut);
  const after = planSplice(cut, cut, edit).cut;
  history.push(cut);
  const overwritten = planSplice(cut, after, { ...edit, at: 24, mode: 'overwrite' }).cut;
  history.push(after);
  expect(history.undo(overwritten)).toEqual(after);
  expect(history.undo(after)).toEqual(baseline);
  expect(history.redo(cut)).toEqual(after);
  history.push(after);
  expect(history.redo(after)).toBeNull();
  expect(cut).toEqual(baseline);
});
it('preserves picture continuity and locked tracks at every integer frame for all source durations', () => {
  for (const mode of ['insert', 'overwrite'] as const)
    for (const shot of [1, 7, 9]) {
      const duration = shot === 1 ? 48 : 24;
      for (let at = 0; at <= cut.length - (mode === 'overwrite' ? duration : 0); at++) {
        const output = planSplice(cut, cut, { mode, shot, at, locked: ['narration'] }).cut;
        const picture = parts(output, 'picture');
        expect(picture.every((p, i) => p.end > p.start && p.start === (picture[i - 1]?.end ?? 0))).toBe(true);
        expect(picture.at(-1)?.end).toBe(cut.length + (mode === 'insert' ? duration : 0));
        expect(parts(output, 'narration')).toEqual(parts(cut, 'narration'));
        for (const p of output.parts) {
          const ref = cut.parts.find((q) => p.number === q.number && q.track === p.track)!;
          if (p.offset < 0 || p.offset + p.end - p.start > ref.end - ref.start)
            throw Error('outside original source');
        }
      }
    }
});
it('rejects locked picture, overrun, unknown shots and fractional placement', () => {
  expect(() => planSplice(cut, cut, { ...edit, locked: ['picture'] })).toThrow('锁定');
  expect(() => planSplice(cut, cut, { ...edit, mode: 'overwrite', at: 73 })).toThrow('片尾');
  for (const test of [{ shot: 5 }, { at: 97 }, { at: 3.2 }, { at: -1 }]) {
    expect(() => planSplice(cut, cut, { ...edit, ...test })).toThrow();
  }
  expect(() => originalCut({ ...sheet, parts: [{ ...sheet.parts[0], endExclusive: 0 }] })).toThrow();
});
it('exports source and record positions without hidden metadata', () => {
  const updated = planSplice(cut, cut, edit).cut;
  const data = editList(sheet, {
    ...updated,
    parts: updated.parts.map((p) => ({ ...p, url: 'private media', label: 'private script' })),
  });
  expect(data.parts.find((p) => p.track === 'picture' && p.start === 60)).toMatchObject({
    sourceIn: 12,
    sourceOut: 48,
    start: 60,
    end: 96,
  });
  expect(JSON.stringify(data)).not.toContain('private');
});
