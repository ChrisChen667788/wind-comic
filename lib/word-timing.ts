import type { SpeedCue } from './subtitle-speed';

export type TimedWord = { text: string; startMs: number; endMs: number };
export type TimedSentence = TimedWord & { id: string; words: TimedWord[] };
export const timingFormat = 'wind-comic/word-times/1';
export function timingTemplate(cues: readonly SpeedCue[]): TimedSentence[] {
  return cues
    .filter((c) => !c.muted && c.label.trim())
    .map((c) => ({
      id: c.id,
      text: c.label,
      startMs: Math.round(c.startSec * 1000),
      endMs: Math.round((c.startSec + c.durationSec) * 1000),
      words: [],
    }))
    .sort((a, b) => a.startMs - b.startMs);
}
const same = (a: TimedSentence, b: TimedSentence) =>
  a.id === b.id && a.text === b.text && a.startMs === b.startMs && a.endMs === b.endMs;
export function matchesTimeline(lines: readonly TimedSentence[], current: readonly TimedSentence[]) {
  return current.length === lines.length && current.every((c, i) => same(c, lines[i]));
}
export function parseTimingFile(input: string, current: readonly TimedSentence[]): TimedSentence[] {
  let data;
  try {
    data = JSON.parse(input.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('请使用 UTF-8 编码的 JSON 文件。');
  }
  if (
    data?.format !== timingFormat ||
    !Array.isArray(data.cues) ||
    !data.cues.length ||
    data.cues.length > current.length
  )
    throw new Error('请按本页模板填写词级时间。');
  const map = new Map(current.map((c) => [c.id, c]));
  const loaded = new Map<string, TimedWord[]>();
  let total = 0;
  for (const row of data.cues) {
    const original = map.get(row?.id);
    if (!original || !same(original, row) || loaded.has(row.id))
      throw new Error('文件中的字幕标识、文字或时间已变化，或存在重复的字幕行。');
    if (!Array.isArray(row.words) || row.words.length > 500 || (total += row.words.length) > 50000)
      throw new Error('每句最多 500 个词，单个文件最多 5 万个词。');
    const words = row.words.map((word: TimedWord) => {
      if (
        typeof word?.text !== 'string' ||
        !word.text.trim() ||
        word.text.length > 300 ||
        !Number.isSafeInteger(word.startMs) ||
        !Number.isSafeInteger(word.endMs) ||
        word.startMs < row.startMs ||
        word.endMs > row.endMs ||
        word.endMs <= word.startMs
      )
        throw new Error('词区间须在原句内。请核对文字及以毫秒为单位的起止时间。');
      return { text: word.text, startMs: word.startMs, endMs: word.endMs };
    });
    loaded.set(row.id, words);
  }
  // A partial file must never clear the unsupplied sentences.
  return current.map((c) => (loaded.has(c.id) ? { ...c, words: loaded.get(c.id)! } : c));
}

const compact = (text: string) => text.normalize('NFC').replace(/\s+/gu, '');
export function inspectWords(cue: TimedSentence) {
  // Keep notes on the original word. Collect gaps from coverage, not the order of the transcript.
  const notes = cue.words.map((): string[] => []);
  const timeline: number[] = [];
  cue.words.forEach((w, i) => {
    if (
      !Number.isSafeInteger(w.startMs) ||
      !Number.isSafeInteger(w.endMs) ||
      w.startMs < cue.startMs ||
      w.startMs >= w.endMs ||
      w.endMs > cue.endMs
    )
      notes[i].push('超出原句或时间无效');
    else timeline.push(i);
    if (i && w.startMs < cue.words[i - 1].startMs) notes[i].push('词序错位');
  });
  timeline.sort((a, b) => cue.words[a].startMs - cue.words[b].startMs || a - b);
  let coveredUntil = cue.startMs;
  let last = -1;
  for (const i of timeline) {
    const w = cue.words[i];
    if (w.startMs < coveredUntil)
      notes[i].push('重叠 ' + (Math.min(coveredUntil, w.endMs) - w.startMs) + ' ms');
    if (w.startMs > coveredUntil) notes[i].push('前空隙 ' + (w.startMs - coveredUntil) + ' ms');
    if (w.endMs > coveredUntil) {
      coveredUntil = w.endMs;
      last = i;
    }
  }
  if (last >= 0 && coveredUntil < cue.endMs)
    notes[last].push('尾部空隙 ' + (cue.endMs - coveredUntil) + ' ms');
  const mismatch = !!cue.words.length && compact(cue.text) !== compact(cue.words.map((w) => w.text).join(''));
  const blocked = mismatch || notes.some((row) => row.some((note) => !note.includes('空隙')));
  return { notes, mismatch, blocked };
}
export function moveWord(
  cue: TimedSentence,
  index: number,
  delta: number,
  mode: 'start' | 'end' | 'move',
): TimedSentence {
  const old = cue.words[index];
  if (!old || !Number.isFinite(delta)) return cue;
  const diff = Math.round(
    Math.max(
      mode === 'end' ? old.startMs + 1 - old.endMs : cue.startMs - old.startMs,
      Math.min(delta, mode === 'start' ? old.endMs - old.startMs - 1 : cue.endMs - old.endMs),
    ),
  );
  const words = cue.words.slice();
  words[index] = {
    ...old,
    startMs: old.startMs + (mode === 'end' ? 0 : diff),
    endMs: old.endMs + (mode === 'start' ? 0 : diff),
  };
  return { ...cue, words };
}
export function timingJson(cues: readonly TimedSentence[]) {
  return JSON.stringify({ format: timingFormat, cues }, null, 2) + '\n';
}
