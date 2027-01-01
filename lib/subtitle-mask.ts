import {
  buildCaptionForceStyle,
  captionFontSize,
  karaokeFontSize,
  captionSafeBottomRatio,
  type CaptionPreset,
  type CaptionPlatform,
} from './caption-style';
import { planForFrame, timeCues, type Measure } from './text-fit';
import type { SpeedCue } from './subtitle-speed';

export const screens = {
  '9:16': [720, 1280],
  '1:1': [1080, 1080],
  '16:9': [1280, 720],
} as const;
export type Aspect = keyof typeof screens;
export type Mask = { top: number; right: number; bottom: number };
export type Preview = {
  aspect: Aspect;
  platform: CaptionPlatform;
  style: CaptionPreset;
  fps: number;
  mask: Mask;
};
export function defaultMask(platform: CaptionPlatform): Mask {
  // Playback estimates, independent of the margins actually used for burning in text.
  if (platform === 'none') return { top: 9, right: 0, bottom: 12 };
  return { top: 10, right: 14, bottom: Math.round(100 * captionSafeBottomRatio(platform, true)) };
}
export type Box = { left: number; right: number; top: number; bottom: number };
export function collisions(box: Box, mask: Mask, width: number, height: number) {
  const top = (mask.top * height) / 100;
  const bottom = height * (1 - mask.bottom / 100);
  const hits: string[] = [];
  if (mask.top && box.top < top) hits.push('标题');
  if (mask.right && box.right > width * (1 - mask.right / 100) && box.top < bottom && box.bottom > top)
    hits.push('侧栏');
  if (mask.bottom && box.bottom > bottom) hits.push('底部控件');
  if (box.left < 0 || box.right > width || box.top < 0 || box.bottom > height) hits.push('超出画面');
  return hits;
}

export function frameRange(start: number, duration: number, fps: number) {
  // A sample at the exclusive out point belongs to the next cue.
  const first = Math.max(0, Math.ceil(start * fps - 1e-8));
  const last = Math.ceil((start + duration) * fps - 1e-8) - 1;
  return first <= last ? { first, last } : null;
}

export function inspectCaptions(cues: readonly SpeedCue[], preview: Preview, measure: Measure) {
  const { aspect, style, mask, platform, fps } = preview;
  const [w, h] = screens[aspect];
  const vertical = h > w;
  const animated = style === 'karaoke';
  const height = animated ? karaokeFontSize(h, vertical) : (captionFontSize(style, vertical) * h) / 288;
  const lineRatio = 1.1;
  const active = cues
    .map((cue, index) => ({ ...cue, index }))
    .filter((cue) => !cue.muted && cue.label.trim());
  const valid = active.filter(
    (cue) => Number.isFinite(cue.startSec + cue.durationSec) && cue.startSec >= 0 && cue.durationSec > 0,
  );
  const plan = planForFrame(
    valid.map((cue) => cue.label),
    { w, h, lineHeightPx: height, lineRatio, measure },
  );
  const lineHeight = height * plan.scale;
  const fontSize = lineHeight / lineRatio;
  // Reuse the composer's SRT style, whose vertical coordinates are in 288 units.
  const srt = buildCaptionForceStyle(style, 'sans-serif', { vertical });
  const margin = animated
    ? h * captionSafeBottomRatio(platform, vertical)
    : (Number(/MarginV=(\d+)/.exec(srt)?.[1]) * h) / 288;
  const outline = animated
    ? Math.max(2, Math.round(lineHeight * 0.06))
    : (Number(/,Outline=(\d+)/.exec(srt)?.[1]) * h) / 288;
  const rows = valid.flatMap((cue) =>
    timeCues(plan.cuesOf(cue.label), cue.startSec, cue.durationSec).map((part, index) => {
      const text = part.text.split('\n');
      const lines = text.map((line, i) => {
        const width = measure(line) * fontSize;
        const bottom = h - margin - (text.length - i - 1) * lineHeight;
        const box = {
          left: (w - width) / 2 - outline,
          right: (w + width) / 2 + outline,
          top: bottom - lineHeight - outline,
          bottom: bottom + outline,
        };
        return { line, box, hits: collisions(box, mask, w, h) };
      });
      const frames = frameRange(part.start, part.dur, fps);
      return {
        key: cue.id + '/' + index,
        id: cue.id,
        segment: cue.index + 1,
        part: index + 1,
        frames,
        lines,
        flagged: !frames || lines.some((line) => line.hits.length > 0),
      };
    }),
  );
  return { w, h, rows, fontSize, outline, invalid: active.length - valid.length };
}

export type Layout = ReturnType<typeof inspectCaptions>;
export type Row = Layout['rows'][number];
