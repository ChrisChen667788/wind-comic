import { it, expect } from 'vitest';
import { noticeLayout, type Notice } from '@/lib/notice-layout';
import { inspectCaptions, defaultMask, collisions, type Preview } from '@/lib/subtitle-mask';
import { countReadingUnits, readingProfiles } from '@/lib/subtitle-speed';
const width = (s: string) => Array.from(s).length;
const ink = (s: string) => ({ width: width(s) * 30, above: 29, below: 5 });
const doc: Notice = { text: '示例文字', language: 'zh', start: 0, duration: 8, bottom: false, size: 30 };
const preview: Preview = {
  aspect: '9:16',
  style: 'clean',
  platform: 'douyin',
  mask: defaultMask('douyin'),
  fps: 24,
};
const empty = inspectCaptions([], preview, width);
it('lays out complete multilingual copy across three shapes, three timebases, and three estimated platform masks', () => {
  const samples = {
    zh: '产品使用场景为演示。\n请参考实物。',
    en: 'Product shown for illustration only.',
    ja: 'この映像はイメージです。',
    ko: '제품은 연출된 예시입니다.',
    ru: 'Демонстрация комплектации.',
  };
  for (const aspect of ['9:16', '16:9', '1:1'] as const)
    for (const fps of [24, 25, 30])
      for (const platform of ['douyin', 'xiaohongshu', 'none'] as const) {
        const p = { ...preview, aspect, fps, platform, mask: defaultMask(platform) };
        const track = inspectCaptions([], p, width);
        for (const language of Object.keys(samples) as (keyof typeof samples)[]) {
          const text = samples[language];
          const result = noticeLayout({ ...doc, text, language }, p, track, 10, ink);
          if (!result.ok) throw new Error(result.message);
          expect(result.lines.join('')).toBe(text.replace(/\n/g, ''));
          expect(result.need).toBe(
            Math.max(
              2 * fps,
              Math.ceil((countReadingUnits(text, language) * fps) / readingProfiles[language].limit - 1e-9),
            ),
          );
          expect(collisions(result.box, p.mask, track.w, track.h)).toEqual([]);
          expect(result.hits).toEqual([]);
        }
      }
});
it('checks full-width and fractional captions, preserves grapheme clusters and never ellipsizes', () => {
  const input = 'A\u0301'.repeat(50);
  const layout = noticeLayout({ ...doc, text: input }, preview, empty, 10, ink);
  if (!layout.ok) throw new Error(layout.message);
  expect(layout.lines.join('')).toBe(input);
  expect(layout.lines.every((line) => line.endsWith('\u0301'))).toBe(true);
  const over = noticeLayout({ ...doc, text: '文'.repeat(680), duration: 100 }, preview, empty, 120, ink);
  expect(over.ok).toBe(false);
  if (!over.ok) expect(over.message).toContain('未截断');
  expect(noticeLayout({ ...doc, text: 'A'.repeat(1801) }, preview, empty, 100, ink).ok).toBe(false);
  for (const patch of [
    { start: 3 },
    { duration: NaN },
    { start: -1 },
    { duration: 1.999 },
    { text: '   ' },
    { size: 15 },
    { size: 65 },
  ]) {
    expect(noticeLayout({ ...doc, ...patch }, preview, empty, 10, ink).ok).toBe(false);
  }
  expect(noticeLayout(doc, preview, empty, 10, () => ({ width: NaN, above: 2, below: 1 })).ok).toBe(false);
});
it('rounds up to a whole readable frame and checks the actual end against the cut', () => {
  const d = { ...doc, text: '字'.repeat(19) };
  const need = Math.ceil((19 * 24) / 9);
  expect(noticeLayout({ ...d, duration: (need - 1) / 24 }, preview, empty, 10, ink).ok).toBe(false);
  const result = noticeLayout({ ...d, start: 0.2, duration: need / 24 }, preview, empty, 10, ink);
  if (!result.ok) throw new Error(result.message);
  expect(result.time).toEqual({ first: 5, last: 5 + need - 1 });
  expect(noticeLayout({ ...doc, start: 0.1 }, preview, empty, 8, ink).ok).toBe(false);
});
it('intersects captions only for shared frames and positions and refuses unmeasured cues', () => {
  const cue = { id: 'caption', label: '重叠字幕', startSec: 2, durationSec: 2, muted: false };
  const mask = defaultMask('douyin');
  const p = { ...preview, mask };
  const track = inspectCaptions([cue], p, width);
  const inspect = (bottom: boolean, duration: number) =>
    noticeLayout({ ...doc, bottom, duration }, p, track, 10, ink);
  const earlier = inspect(true, 2),
    same = inspect(true, 2.1),
    above = inspect(false, 2.1);
  if (!earlier.ok || !same.ok || !above.ok) throw new Error('layout');
  const noMask = noticeLayout(
    { ...doc, bottom: true, duration: 2.1 },
    { ...p, mask: { top: 0, bottom: 0, right: 0 } },
    track,
    10,
    ink,
  );
  if (!noMask.ok) throw new Error(noMask.message);
  expect(noMask.hits).toHaveLength(0);
  expect(earlier.hits.length).toBe(0);
  expect(same.hits.map((c) => c.id)).toEqual(['caption']);
  expect(above.hits.length).toBe(0);
  expect(noticeLayout(doc, p, inspectCaptions([{ ...cue, durationSec: 0 }], p, width), 10, ink).ok).toBe(
    false,
  );
  expect(noticeLayout(doc, p, inspectCaptions([{ ...cue, muted: true }], p, width), 10, ink).ok).toBe(true);
});
