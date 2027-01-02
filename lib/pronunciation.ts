// The spoken form is ordinary text. Never interpret user-provided tags or replace inside a replacement.
export interface Reading {
  word: string;
  reading: string;
  region: string;
  example: string;
}
export const MAX_READINGS = 100;
export function parseReadings(input: unknown): Reading[] | null {
  if (!Array.isArray(input) || input.length > MAX_READINGS) return null;
  const result: Reading[] = [];
  const seen = new Set<string>();
  const clean = (s: unknown, max: number) =>
    typeof s === 'string' && s.length <= max && !/[\p{Cc}\p{Cf}<>]/u.test(s) ? s.trim() : null;
  for (const item of input) {
    const word = clean(item?.word, 48);
    const reading = clean(item?.reading, 64);
    const region = clean(item?.region ?? '', 40);
    const example = clean(item?.example ?? '', 200);
    if (
      !word ||
      !reading ||
      seen.has(word) ||
      region === null ||
      example === null ||
      !/[\p{L}\p{N}]/u.test(word) ||
      !/^[\p{L}\p{N}\p{M} ·.’'-]+$/u.test(reading) ||
      !/[\p{L}\p{N}]/u.test(reading)
    )
      return null;
    seen.add(word);
    result.push({ word, reading, region, example });
  }
  return result;
}

export function readingFor(entries: Reading[]) {
  // Match a literal phrase at the earliest position, longest first. Protect Latin word boundaries.
  const groups = new Map<string, Reading[]>();
  for (const item of [...entries].sort((a, b) => b.word.length - a.word.length)) {
    const list = groups.get(item.word[0]) ?? [];
    list.push(item);
    groups.set(item.word[0], list);
  }
  const latin = (s: string) => /[\p{Script=Latin}\p{N}_]/u.test(s);
  return (text: string) => {
    if (!entries.length) return text;
    let output = '',
      i = 0;
    while (i < text.length) {
      const match = groups
        .get(text[i])
        ?.find(
          ({ word }) =>
            text.startsWith(word, i) &&
            !(latin(word[0]) && latin(text[i - 1] ?? '')) &&
            !(latin(word[word.length - 1]) && latin(text[i + word.length] ?? '')),
        );
      if (match) {
        output += match.reading;
        i += match.word.length;
      } else output += text[i++];
    }
    return output;
  };
}

export const readingUses = ['地名', '非遗名称', '方言段落'] as const;
export type ApprovedReading = {
  word: string;
  category: (typeof readingUses)[number];
  startMs: number;
  endMs: number;
};
export type ReadingDecision = ({ action: 'confirm' } & ApprovedReading) | { action: 'unlock'; word: string };
export function readingDecision(input: unknown): ReadingDecision | null {
  const x = input as ReadingDecision;
  if (!x || typeof x.word !== 'string' || !x.word.trim() || x.word.length > 48) return null;
  if (x.action === 'unlock') return { action: 'unlock', word: x.word };
  if (
    x.action !== 'confirm' ||
    !readingUses.includes(x.category) ||
    !Number.isSafeInteger(x.startMs) ||
    !Number.isSafeInteger(x.endMs) ||
    x.startMs < 0 ||
    x.endMs <= x.startMs ||
    x.endMs > 120000
  )
    return null;
  return { action: 'confirm', word: x.word, category: x.category, startMs: x.startMs, endMs: x.endMs };
}
