import { estimateSpeechSec } from './tts-prosody';

export interface EpisodeLine {
  line: number;
  text: string;
  spoken: boolean;
  ticks: number;
}

// Keep ordinals, including for identical lines. Heading and action lines travel just like dialogue.
export function episodeLines(text: string) {
  if (text.length > 32000) throw new RangeError('原稿超过 32,000 个字符，请分批拆集。');
  const lines: EpisodeLine[] = [];
  for (const [i, raw] of text.split(/\r\n?|\n/).entries()) {
    const value = raw.trim();
    if (!value) continue;
    const action = /^(?:△|▲|(?:动作|画面)\s*[:：])/u.test(value);
    const heading =
      /^(?:(?:场景|場景|场次|場次|scene)\s*[:：]|(?:INT|EXT)\.\s+|第[一二三四五六七八九十百零〇两\d]+场(?:\s|$))/iu.test(
        value,
      );
    const spoken = !heading && !action;
    const words = value.replace(/^[\p{L}·][\p{L}\p{N}· ._’'-]{0,39}\s*[:：]\s*/u, '');
    const ticks = heading
      ? 0
      : action
        ? 200
        : Math.round(100 * (estimateSpeechSec(words) || Array.from(words).length / 4)) + 25;
    lines.push({ line: i + 1, text: value, spoken, ticks });
  }
  return lines;
}
export function defaultBoundaries(size: number, count: number) {
  if (!Number.isSafeInteger(size) || !Number.isSafeInteger(count) || count < 1 || count > Math.min(size, 50))
    throw new RangeError('集数应为 1 到 50 之间的整数，且不能多于段落数。');
  return Array.from({ length: count - 1 }, (_, index) => Math.floor((size * (index + 1)) / count));
}
export function divideEpisodes(lines: EpisodeLine[], boundaries: number[]) {
  if (boundaries.length >= 50) throw new RangeError('单系列最多 50 集。');
  let start = 0;
  return [...boundaries, lines.length].map((end) => {
    if (!Number.isSafeInteger(end) || end <= start || end > lines.length)
      throw new RangeError('每集至少保留一段。');
    const rows = lines.slice(start, end);
    const result = {
      start,
      end,
      premise: rows.map((x) => x.text).join('\n'),
      duration: rows.reduce((n, x) => n + x.ticks, 0),
      spoken: rows.filter((x) => x.spoken).length,
    };
    start = end;
    return result;
  });
}
