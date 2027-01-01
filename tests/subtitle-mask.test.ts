import { it, expect } from 'vitest';
import { inspectCaptions, defaultMask, collisions, frameRange, type Preview } from '@/lib/subtitle-mask';
import { makeMeasure } from '@/lib/text-fit';
const cue = {
  id: 'track-1',
  startSec: 0,
  durationSec: 5,
  muted: false,
  label: '乘上最后一班火车穿过这座小城去看春天的花开满山谷。'.repeat(3),
};
const preview: Preview = {
  aspect: '9:16',
  platform: 'douyin',
  style: 'clean',
  fps: 24,
  mask: defaultMask('douyin'),
};
const measure = makeMeasure(null);
it('uses half-open sample ranges; two adjacent cuts never claim the same frame', () => {
  expect(frameRange(1 / 24, 1 / 24, 24)).toEqual({ first: 1, last: 1 });
  expect(frameRange(1.001, 0.999, 30)).toEqual({ first: 31, last: 59 });
  expect(frameRange(1.0001, 0.01, 25)).toBeNull();
  expect(frameRange(0.1 + 0.2, 0.3, 30)).toEqual({ first: 9, last: 17 });
});
it('touching a control edge is allowed; zero-sized regions are ignored', () => {
  const mask = { top: 10, right: 15, bottom: 20 };
  const b = { left: 10, top: 10, right: 85, bottom: 80 };
  expect(collisions(b, mask, 100, 100)).toEqual([]);
  expect(collisions({ ...b, right: 86 }, mask, 100, 100)).toEqual(['侧栏']);
  expect(collisions({ ...b, top: 9, bottom: 81 }, mask, 100, 100)).toEqual(['标题', '底部控件']);
  expect(collisions({ ...b, top: 85, bottom: 95, right: 91 }, mask, 100, 100)).toEqual(['底部控件']);
  expect(collisions({ ...b, left: -1 }, mask, 100, 100)).toEqual(['超出画面']);
});
it.each(['9:16', '16:9', '1:1'] as const)(
  'maps a long subtitle to lines and split cue frames in %s',
  (aspect) => {
    const { rows } = inspectCaptions(
      [cue],
      { ...preview, aspect, fps: 25, mask: { right: 0, top: 0, bottom: 40 } },
      measure,
    );
    expect(rows.length).toBeGreaterThan(1);
    expect(rows[0].frames?.first).toBe(0);
    expect(rows.at(-1)?.frames?.last).toBe(124);
    expect(rows.flatMap((r) => r.lines.map((l) => l.line)).join('')).toEqual(cue.label);
    for (const [i, row] of rows.entries()) {
      expect(row.lines.length).toBeLessThanOrEqual(2);
      expect(row.lines.at(-1)?.hits).toContain('底部控件');
      expect(row.id).toBe(cue.id);
      if (i) expect(row.frames?.first).toBe(rows[i - 1].frames!.last + 1);
    }
  },
);
it('evaluates line boxes separately and preserves user input', () => {
  const mask = { top: 0, bottom: 22, right: 0 };
  const result = inspectCaptions([cue], { ...preview, mask }, measure);
  expect(
    result.rows.some(
      (r) => r.lines.length === 2 && !r.lines[0].hits.length && r.lines[1].hits.includes('底部控件'),
    ),
  ).toBe(true);
  expect(cue.durationSec).toBe(5);
});
it('takes karaoke margins from the target and keeps the simulated controls independent', () => {
  const one = { ...cue, label: '朝日' };
  const opts = { ...preview, style: 'karaoke' as const, mask: { right: 0, top: 0, bottom: 18 } };
  expect(inspectCaptions([one], opts, measure).rows[0].flagged).toBe(false);
  expect(inspectCaptions([one], { ...opts, platform: 'xiaohongshu' }, measure).rows[0].flagged).toBe(true);
  expect(defaultMask('none').right).toBe(0);
});
it('does not count empty or muted cues as failures and surfaces invalid and sub-frame timing', () => {
  const { invalid, rows } = inspectCaptions(
    [
      { ...cue, label: ' ' },
      { ...cue, muted: true },
      { ...cue, durationSec: -1 },
      { ...cue, startSec: 2.001, durationSec: 0.001, label: '过' },
    ],
    preview,
    measure,
  );
  expect(invalid).toBe(1);
  expect(rows).toHaveLength(1);
  expect(rows[0].segment).toBe(4);
  expect(rows[0].flagged).toBe(true);
  expect(rows[0].frames).toBeNull();
});
