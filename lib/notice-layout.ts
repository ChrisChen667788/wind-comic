import { collisions, frameRange, type Box, type Preview, type inspectCaptions } from './subtitle-mask';
import { countReadingUnits, readingProfiles, type ReadingLanguage } from './subtitle-speed';
export type CaptionLayout = ReturnType<typeof inspectCaptions>;
export type Notice = {
  text: string;
  language: ReadingLanguage;
  start: number;
  duration: number;
  size: number;
  bottom: boolean;
};
export type Ink = { width: number; above: number; below: number };
export function noticeLayout(
  doc: Notice,
  preview: Preview,
  track: CaptionLayout,
  total: number,
  measure: (text: string) => Ink,
) {
  const { fps, mask } = preview;
  const { w, h } = track;
  const no = (message: string) => ({ ok: false as const, message });
  if (!doc.text.trim()) return no('请填写需要完整显示的文字。');
  if (doc.text.length > 1800) return no('文本超过排版容量，请分段安排。原文保留。');
  if (
    !Number.isFinite(total) ||
    !(total > 0) ||
    ![doc.start, doc.duration].every(Number.isFinite) ||
    doc.start < 0 ||
    doc.duration <= 0 ||
    doc.start + doc.duration > total + 1e-8
  )
    return no('起止时间需在项目时长内。');
  if (!Number.isInteger(doc.size) || doc.size < 24 || doc.size > 64)
    return no('请将字号设在 24 到 64 像素之间。');
  const time = frameRange(doc.start, doc.duration, fps);
  const chars = countReadingUnits(doc.text, doc.language);
  const need = Math.max(fps * 2, Math.ceil((chars * fps) / readingProfiles[doc.language].limit - 1e-9));
  if (!time || time.last - time.first + 1 < need || doc.duration * fps + 1e-8 < need)
    return no('阅读时间不足，至少需要 ' + need + ' 帧（' + Math.ceil((100 * need) / fps) / 100 + ' 秒）。');
  if (track.invalid > 0 || track.rows.some((r) => !r.frames))
    return no('有字幕时间无效，无法排除遮挡。请先核对字幕。');
  const inset = Math.ceil(Math.min(w, h) * 0.04);
  const pad = Math.ceil(doc.size * 0.6);
  const left = inset,
    right = Math.floor(w * (1 - mask.right / 100)) - inset;
  const top = Math.ceil((h * mask.top) / 100) + inset,
    bottom = Math.floor(h * (1 - mask.bottom / 100)) - inset;
  const max = right - left - 2 * pad;
  if (max <= doc.size || bottom <= top) return no('控件遮挡后空间不足，请调整画幅或遮挡范围。');
  const split = new Intl.Segmenter('und', { granularity: 'grapheme' });
  const lines: string[] = [];
  const fits = (line: string) => {
    const n = measure(line).width;
    return Number.isFinite(n) && n >= 0 && n <= max;
  };
  for (const paragraph of doc.text.split(/\r\n?|\n|\u2028|\u2029/u)) {
    let current = '';
    for (const { segment } of split.segment(paragraph)) {
      if (!fits(current + segment)) {
        if (!current || !fits(segment)) return no('单字宽度超出安全区，请调整字号。');
        lines.push(current);
        current = '';
      }
      current += segment;
    }
    lines.push(current);
  }
  const metrics = lines.map(measure);
  if (!metrics.every((m) => Number.isFinite(m.above + m.below + m.width) && m.width <= max))
    return no('无法完整测量文字。');
  const above = Math.ceil(Math.max(doc.size, ...metrics.map((i) => i.above)));
  const below = Math.ceil(Math.max(doc.size * 0.25, ...metrics.map((i) => i.below)));
  const step = above + below + Math.ceil(doc.size * 0.16);
  const height = 2 * pad + (lines.length - 1) * step + above + below;
  if (height > bottom - top)
    return no('全文共 ' + lines.length + ' 行，安全区放不下。请调整画幅、字号或分段，未截断原文。');
  const y = doc.bottom ? bottom - height : top;
  const box = { left, right, top: y, bottom: y + height };
  if (collisions(box, mask, w, h).length) return no('与平台控件冲突，请调整位置。');
  const near = (b: Box) =>
    b.top < box.bottom + 4 && b.bottom > box.top - 4 && b.left < box.right && b.right > box.left;
  const hits = track.rows.filter(
    (r) =>
      r.frames &&
      r.frames.first <= time.last &&
      r.frames.last >= time.first &&
      r.lines.some((l) => near(l.box)),
  );
  return { ok: true as const, time, box, lines, step, above, pad, need, hits };
}
