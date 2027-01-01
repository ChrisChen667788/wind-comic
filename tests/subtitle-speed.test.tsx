import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { countReadingUnits, auditSubtitleSpeed } from '@/lib/subtitle-speed';
import { SubtitleSpeedPanel } from '@/components/project/subtitle-speed-panel';
afterEach(cleanup);
const cue = { id: 'subtitle-shot-1', label: '看到你了。', startSec: 0, durationSec: 1, muted: false };
it('counts punctuation, spaces, half-width text and composed characters without splitting graphemes', () => {
  expect(countReadingUnits('私、\n東京。', 'ja')).toBe(5);
  expect(countReadingUnits('明日 A1!', 'zh')).toBe(4);
  expect(countReadingUnits('한글'.normalize('NFD'), 'ko')).toBe(2);
  expect(countReadingUnits('👨‍👩‍👧‍👦', 'custom')).toBe(1);
  expect(countReadingUnits('e\u0301, a', 'en')).toBe(4);
  expect(countReadingUnits('я, ты', 'ru')).toBe(5);
});
it('keeps grapheme boundaries on both sides of a line break', () => {
  expect(countReadingUnits('A\r\nB\u2028C\u2029D', 'en')).toBe(4);
  expect(countReadingUnits('🇯\n🇵', 'ja')).toBe(2);
  expect(countReadingUnits('🇯🇵', 'ja')).toBe(1);
});
it('flags only speeds strictly above the selected threshold without rounding early', () => {
  const rows = auditSubtitleSpeed(
    [
      { ...cue, durationSec: 1.25 },
      { ...cue, id: 's2', durationSec: 1.249 },
    ],
    'ja',
    4,
  );
  expect(rows.map((r) => r.over)).toEqual([false, true]);
  expect(rows[1].minimum).toBe(1.25);
  expect(auditSubtitleSpeed([{ ...cue, label: 'Это очень длинное предложение.' }], 'ru', 17)[0].over).toBe(
    true,
  );
});
it('ignores silent and empty text, preserves order and identifies invalid timing', () => {
  const input = [
    { ...cue, muted: true },
    { ...cue, label: '  ' },
    { ...cue, id: 's3', durationSec: 0 },
    { ...cue, id: 's4', startSec: -1 },
  ];
  const before = JSON.stringify(input);
  const out = auditSubtitleSpeed(input, 'en', 20);
  expect(out.map((r) => r.index)).toEqual([3, 2]);
  expect(out.every((r) => r.rate === null)).toBe(true);
  expect(JSON.stringify(input)).toBe(before);
  for (const limit of [0, 101, NaN, Infinity]) expect(() => auditSubtitleSpeed(input, 'zh', limit)).toThrow();
});
it('updates on language choice and live cue edits, locates by id and handles invalid threshold input', async () => {
  const move = vi.fn();
  const { rerender } = render(<SubtitleSpeedPanel cues={[cue]} onLocate={move} />);
  fireEvent.click(screen.getByText('字幕读速检查'));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('超速 0'));
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ja' } });
  expect(screen.getByRole('status').textContent).toContain('超速 1');
  fireEvent.click(screen.getByText('定位第 1 段'));
  expect(move).toHaveBeenCalledWith(cue.id);
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '0' } });
  expect(screen.getByRole('alert').textContent).toContain('100');
  fireEvent.click(screen.getByText('恢复参考值'));
  rerender(<SubtitleSpeedPanel cues={[{ ...cue, durationSec: 1.25 }]} onLocate={move} />);
  expect(screen.getByRole('status').textContent).toContain('超速 0');
});
