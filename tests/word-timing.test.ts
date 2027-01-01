import { it, expect } from 'vitest';
import {
  timingTemplate,
  parseTimingFile,
  moveWord,
  inspectWords,
  timingJson,
  matchesTimeline,
} from '@/lib/word-timing';
const one = { id: 'a', label: '红雨衣。', startSec: 1, durationSec: 3, muted: false };
const fresh = timingTemplate([one, { ...one, id: 'b', startSec: 4, label: '我们出发。' }]);
const first = {
  ...fresh[0],
  words: [
    { text: '红', startMs: 1000, endMs: 1600 },
    { text: '雨衣。', startMs: 1600, endMs: 4000 },
  ],
};
it('does not infer any word time and excludes silent or empty segments', () => {
  expect(timingTemplate([{ ...one, muted: true }, { ...one, label: ' ' }, one])).toEqual([fresh[0]]);
  expect(fresh[0].words).toEqual([]);
});
it('moves only one interval, reports gaps and overlap, and does not move the next cue', () => {
  const old = [first, fresh[1]],
    before = JSON.stringify(old);
  const changed = moveWord(first, 0, 300, 'move');
  expect(changed.words[0]).toMatchObject({ startMs: 1300, endMs: 1900 });
  expect(changed.words[1]).toBe(first.words[1]);
  expect(inspectWords(changed)).toMatchObject({ notes: [['前空隙 300 ms'], ['重叠 300 ms']], blocked: true });
  expect(JSON.stringify(old)).toEqual(before);
  const checked = parseTimingFile(timingJson([changed]), old);
  expect(checked[1]).toBe(old[1]);
  expect(checked[1].startMs).toBe(4000);
});
it('constrains each handle to the sentence, not the previous or next word', () => {
  expect(moveWord(first, 1, 99999, 'move').words[1]).toEqual(first.words[1]);
  expect(moveWord(first, 1, -99999, 'move').words[1]).toMatchObject({ startMs: 1000, endMs: 3400 });
  expect(moveWord(first, 1, -99999, 'end').words[1].endMs).toBe(1601);
  expect(moveWord(first, 0, 99999, 'start').words[0].startMs).toBe(1599);
  expect(moveWord(first, 0, Infinity, 'start')).toBe(first);
});
it('notices reversed order, nested overlaps, different punctuation and NFC equivalence', () => {
  const swapped = { ...first, words: first.words.slice().reverse() };
  expect(inspectWords(swapped).notes[1]).toContain('词序错位');
  expect(inspectWords(swapped).mismatch).toBe(true);
  const nested = {
    ...first,
    words: [
      { text: '红', startMs: 1100, endMs: 3600 },
      { text: '雨', startMs: 1200, endMs: 1400 },
      { text: '衣。', startMs: 1500, endMs: 1900 },
    ],
  };
  expect(inspectWords(nested).notes[2]).toContain('重叠 400 ms');
  expect(inspectWords({ ...first, text: '红雨衣' }).mismatch).toBe(true);
  expect(
    inspectWords({
      ...first,
      text: 'Café noir',
      words: first.words.map((w, i) => ({ ...w, text: i ? 'noir' : 'Cafe\u0301' })),
    }).blocked,
  ).toBe(false);
});
it('preserves pauses and exact millisecond values in JSON and drops foreign fields', () => {
  const edited = moveWord(first, 0, -11, 'end');
  const check = inspectWords(edited);
  expect(check.notes[1]).toEqual(['前空隙 11 ms']);
  expect(check.blocked).toBe(false);
  const payload = JSON.parse(timingJson([edited]));
  payload.cues[0].path = 'never';
  payload.cues[0].words[0].url = 'never';
  const rows = parseTimingFile('\uFEFF' + JSON.stringify(payload), fresh);
  expect(rows).toEqual([edited, fresh[1]]);
  expect(timingJson(rows)).not.toContain('never');
});
it('blocks a mismatched timeline, duplicate ids, malformed words and invalid boundaries without losing drafts', () => {
  const prior = timingJson([first]);
  for (const raw of [
    '{',
    'null',
    timingJson([first, first]),
    timingJson([{ ...first, id: 'z' }]),
    timingJson([{ ...first, text: 'new' }]),
    ...[-1, 999, 1300.1, 1600, 4000].map((startMs) =>
      timingJson([{ ...first, words: [{ ...first.words[0], startMs }] }]),
    ),
  ])
    expect(() => parseTimingFile(raw, [first])).toThrow();
  expect(matchesTimeline([first], [{ ...first, startMs: 1001 }])).toBe(false);
  expect(prior).toEqual(timingJson([first]));
});

it('reports reversed, touching words as an order issue without inventing overlap or silence', () => {
  const cue = {
    ...first,
    words: [
      { text: '红', startMs: 1600, endMs: 4000 },
      { text: '雨衣。', startMs: 1000, endMs: 1600 },
    ],
  };
  const original = timingJson([cue]);
  expect(inspectWords(cue)).toEqual({ notes: [[], ['词序错位']], blocked: true, mismatch: false });
  expect(timingJson([cue])).toBe(original);
});

it('measures the trailing pause from the last covered instant, even with nested words', () => {
  const cue = {
    ...first,
    words: [
      { text: '红', startMs: 1000, endMs: 3600 },
      { text: '雨衣。', startMs: 1500, endMs: 1700 },
    ],
  };
  expect(inspectWords(cue).notes).toEqual([['尾部空隙 400 ms'], ['重叠 200 ms']]);
  expect(inspectWords(moveWord(cue, 0, 400, 'end')).notes).toEqual([[], ['重叠 200 ms']]);
});
