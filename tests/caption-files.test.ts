import { it, expect } from 'vitest';
import { previewTextFile, numberedCaptions, renderTextFile, checkSelection } from '@/lib/caption-files';
import { buildSrt, buildSrtEntry, buildSrtWithStarts } from '@/lib/text-control';
const one = {
  id: 'subtitle-shot-2',
  label: '红雨衣\n风 < 3 & 手写 &lt;',
  startSec: 59.9996,
  durationSec: 1.001,
  muted: false,
};
const cues = numberedCaptions([
  one,
  { ...one, id: 'subtitle-shot-1', startSec: 0, durationSec: 5, label: '始まり。' },
  { ...one, id: 'narration-1' },
  { ...one, id: 'subtitle-shot-3', muted: true },
]);
it.each(['srt', 'vtt'] as const)(
  'preserves line breaks and milliseconds across %s export and import',
  (format) => {
    expect(cues).toHaveLength(2);
    const raw = renderTextFile(cues, format);
    expect(raw).toContain(
      format === 'srt' ? '00:01:00,000 --> 00:01:01,001' : '00:01:00.000 --> 00:01:01.001',
    );
    const v = previewTextFile('\ufeff' + raw.replace(/\n/g, '\r\n'), cues, 62000);
    expect(v.errors).toEqual([]);
    expect(v.missing).toEqual([]);
    expect(v.rows.every((r) => !r.changed)).toBe(true);
    expect(v.rows.map((r) => r.label)).toEqual(cues.map((c) => c.label));
  },
);
it('only matches unnumbered VTT cues when there is a unique starting point', () => {
  const raw = 'WEBVTT\n\n01:00.000 --> 01:01.001\n风\n停了。';
  const p = previewTextFile(raw, cues, 62000);
  expect(p.errors).toEqual([]);
  expect(p.missing).toEqual([1]);
  expect(p.rows[0]).toMatchObject({ number: 2, id: 'subtitle-shot-2', changed: true, label: '风\n停了。' });
  expect(previewTextFile(raw, [cues[1], cues[1]], 62000).errors.length).toBe(1);
});
it('does not silently renumber a shortened file', () => {
  const shorter = renderTextFile([cues[1]], 'srt');
  expect(previewTextFile(shorter, cues, 62000).errors[0]).toContain('冲突');
});
it('detects overlap with an unselected row and allows both changes when the boundary is shared', () => {
  const original = [
    { ...cues[0], endMs: 5000 },
    { ...cues[1], startMs: 5000 },
  ];
  const update = [
    { ...original[0], endMs: 5101 },
    { ...original[1], startMs: 5101 },
  ];
  expect(checkSelection(original, [update[0]])).toEqual([1, 2]);
  expect(checkSelection(original, update)).toEqual([]);
  expect(checkSelection(original, [{ ...update[1], startMs: -1 }])).toEqual([1, 2]);
});
it('refuses corrupt characters, duplicate numbers, invalid timestamps, unsorted blocks and cue tags', () => {
  const file = renderTextFile(cues, 'vtt');
  const changed = [
    file.replace('00:01:00.000', '00:01:00,000'),
    file.replace('00:01:00.000', '00:01:60.000'),
    file.replace('00:01:00.000', '00:01:02.000'),
    file.replace('00:00:05.000', '00:00:00.000'),
    file.replace('始まり。', '\ufffd'),
    file.replace('始まり。', '<b>ok</b>'),
    file.replace('始まり。', ''),
    file.replace('\n2\n', '\n1\n'),
    file.replace('00:01:01.001', '00:02:00.000'),
    file.replace('00:00:00.000', '00:00:03.000').replace('00:01:00.000', '00:00:02.000'),
  ];
  for (const invalid of changed)
    expect(previewTextFile(invalid, cues, 62000).errors.length, invalid).toBeGreaterThan(0);
});
it('catches merged blocks and avoids dropping lines on export', () => {
  expect(() => renderTextFile([{ ...cues[0], label: 'one\n\ntwo' }], 'srt')).toThrow();
  expect(
    previewTextFile(renderTextFile(cues, 'srt').replace('\n\n', '\n'), cues, 62000).errors.length,
  ).toBeGreaterThan(0);
});

it('does not hide a long overlap behind a shorter cue, and ignores an unrelated pre-existing overlap', () => {
  const rows = [
    { ...cues[0], endMs: 1000 },
    { ...cues[1], startMs: 900, endMs: 1200 },
    { id: 'c', startMs: 2000, endMs: 3000, label: 'end' },
  ];
  expect(checkSelection(rows, [rows[2]])).toEqual([]);
  expect(checkSelection(rows, [{ ...rows[0], endMs: 2500 }])).toEqual([1, 2, 3]);
});

it('uses the decoded cue length for VTT even at the maximum escaped size', () => {
  for (const label of ['&'.repeat(12_000), '夏 < 冬 &amp; 🍋'.repeat(800)]) {
    const original = [{ ...cues[0], label }];
    const text = renderTextFile(original, 'vtt');
    expect(text.length).toBeGreaterThan(12_000);
    const preview = previewTextFile(text, original, 62_000);
    expect(preview.errors).toEqual([]);
    expect(preview.rows).toMatchObject([{ label, changed: false }]);
  }
});

it('rejects a decoded cue over the limit and keeps real tags separate from escaped text', () => {
  const original = [{ ...cues[0], label: '<b>' }];
  const file = renderTextFile(original, 'vtt');
  expect(previewTextFile(file, original, 62_000).rows[0].label).toBe('<b>');
  for (const content of ['&amp;'.repeat(12_000) + 'x', 'x'.repeat(12_001), '<b>']) {
    const preview = previewTextFile(file.replace('&lt;b&gt;', content), original, 62_000);
    expect(preview.errors).toHaveLength(1);
    expect(preview.rows).toEqual([]);
    expect(preview.missing).toEqual([1]);
  }
  expect(() => renderTextFile([{ ...original[0], label: '&'.repeat(12_001) }], 'vtt')).toThrow();
});

it('rounds once before carrying into seconds, minutes and hours in composer SRT', () => {
  for (const [start, stamp] of [
    [0.9994, '00:00:00,999'],
    [0.9997, '00:00:01,000'],
    [59.9997, '00:01:00,000'],
    [3599.9997, '01:00:00,000'],
  ] as const) {
    const raw = buildSrtEntry(1, start, 1, '换乘。');
    expect(raw.split('\n')[1].startsWith(stamp + ' --> ')).toBe(true);
    expect(raw).not.toContain(',1000');
  }
});

it('round-trips sequential and explicit starts through the strict subtitle preview', () => {
  const label = '再等一站。';
  for (const startSec of [59.9997, 3599.9997]) {
    const baseline = numberedCaptions([{ ...one, label, startSec, durationSec: 1 }]);
    const endMs = Math.round((startSec + 1) * 1000);
    for (const srt of [
      buildSrt([{ duration: startSec }, { dialogue: label, duration: 1 }]),
      buildSrtWithStarts([{ dialogue: label, startSec, durSec: 1 }]),
    ]) {
      const result = previewTextFile(srt, baseline, endMs);
      expect(result.errors).toEqual([]);
      expect(result.missing).toEqual([]);
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0]).toMatchObject({ ...baseline[0], changed: false });
    }
  }
});
