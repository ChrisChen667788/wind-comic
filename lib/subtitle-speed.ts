/** Starting points for ordinary subtitles. See docs/subtitle-speed.md for assumptions. */
export const readingProfiles = {
  zh: { label: '简体中文', limit: 9, half: true },
  ja: { label: '日本語', limit: 4, half: true },
  ko: { label: '한국어', limit: 12, half: true },
  ru: { label: 'Русский', limit: 17, half: false },
  en: { label: 'English', limit: 20, half: false },
  custom: { label: '自定', limit: 17, half: false },
} as const;
export type ReadingLanguage = keyof typeof readingProfiles;
export type SpeedCue = { id: string; label: string; muted: boolean; startSec: number; durationSec: number };
let splitter: Intl.Segmenter | undefined;
export function countReadingUnits(label: string, language: ReadingLanguage) {
  // Count grapheme clusters. Line endings carry no display time. Preserve other spaces and punctuation.
  const content = label.normalize('NFC');
  const halves = readingProfiles[language].half;
  splitter ??= new Intl.Segmenter('und', { granularity: 'grapheme' });
  let total = 0;
  for (const { segment } of splitter.segment(content)) {
    if (/^[\r\n\u2028\u2029]+$/u.test(segment)) continue;
    total += halves && /^[\x20-\x7e\uff61-\uff9f]$/u.test(segment) ? 0.5 : 1;
  }
  return total;
}
export function auditSubtitleSpeed(cues: readonly SpeedCue[], language: ReadingLanguage, limit: number) {
  if (!Number.isFinite(limit) || limit < 1 || limit > 100)
    throw new RangeError('每秒上限须在 1 至 100 之间。');
  return cues
    .flatMap((cue, index) => {
      if (cue.muted || !cue.label.trim()) return [];
      const units = countReadingUnits(cue.label, language);
      const timed =
        Number.isFinite(cue.startSec) &&
        cue.startSec >= 0 &&
        Number.isFinite(cue.durationSec) &&
        cue.durationSec > 0;
      const rate = timed ? units / cue.durationSec : null;
      const minimum = Math.ceil((1000 * units) / limit) / 1000;
      const over = rate !== null && rate > limit + 1e-9;
      return [{ ...cue, index, units, rate, minimum, over }];
    })
    .sort((a, b) => a.startSec - b.startSec || a.index - b.index);
}
