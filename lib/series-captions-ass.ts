import { escapeAssText } from './ass-text';
import { captionFonts, resolveCaption, type CaptionView } from './series-captions';

function stamp(cs: number) {
  const two = (n: number) => String(n).padStart(2, '0');
  return (
    Math.floor(cs / 360000) +
    ':' +
    two(Math.floor(cs / 6000) % 60) +
    ':' +
    two(Math.floor(cs / 100) % 60) +
    '.' +
    two(cs % 100)
  );
}

export function seriesCaptionAss(view: CaptionView) {
  const [width, height] =
    view.aspect === '9:16' ? [720, 1280] : view.aspect === '1:1' ? [1080, 1080] : [1280, 720];
  const styles = new Map<string, string>();
  const lines: string[] = [];
  for (const line of view.lines) {
    const { font, color, stale } = resolveCaption(view, line);
    if (stale) throw new Error('未确认的配色');
    const hex = '&H00' + color.slice(5, 7) + color.slice(3, 5) + color.slice(1, 3);
    const name = font + color.slice(1);
    const size = Math.round(Math.min(width, height) * 0.064);
    const bottom = Math.round(height * (height > width ? 0.2 : 0.12));
    styles.set(
      name,
      'Style: ' +
        [
          name,
          captionFonts[font].name,
          size,
          hex,
          hex,
          '&H00000000',
          '&H80000000',
          0,
          0,
          0,
          0,
          100,
          100,
          0,
          0,
          1,
          2,
          1,
          2,
          40,
          40,
          bottom,
          1,
        ].join(','),
    );
    const text = line.label
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
      .split(/\r\n?|\n|\u2028|\u2029/)
      .map(escapeAssText)
      .join('\\N');
    const start = Math.round(line.start * 100),
      end = Math.round(line.end * 100);
    if (end <= start || end >= 3600000) throw new Error('时间超出范围');
    lines.push('Dialogue: 0,' + stamp(start) + ',' + stamp(end) + ',' + name + ',,0,0,0,,' + text);
  }
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: ' + width,
    'PlayResY: ' + height,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles.values(),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...lines,
    '',
  ].join('\r\n');
}
