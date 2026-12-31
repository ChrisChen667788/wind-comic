import { expect, it } from 'vitest';
import { dialogueBlocks, printableDialogue, renderReviewSheets, SheetLimit } from '@/lib/review-sheets';

it.each(['http://example.invalid', '//example.invalid', '/api/serve-file?key=file', 'file:///tmp/x',
  'a@example.invalid', 'example.invalid/path', '10.1.1.1', '％２Ｆ％２Ｆexample.invalid',
  '%252F%252Fprivate', '%25252F%25252Fprivate', '签名 token = value', 'bLOB:foo', 'C:\\private'])(
  'omits private markers in dialogue %#', value => expect(printableDialogue(value)).toContain('已隐藏'),
);
it('preserves safe text and escapes literal tags, including quotes', () => {
  expect(printableDialogue('票价打五折，50%！')).toContain('50%');
  const html = renderReviewSheets([{number: 7, scene: 2, seconds: 3.5, dialogue: '<img src="x"> &'}]);
  expect(html).toContain('&lt;img src=&quot;x&quot;&gt; &amp;');
  expect(html).toContain('3.5 秒');
  expect(html).not.toContain('<img');
});
it('repeats the correct header across a scene, even mid-shot, without duplicating its image', () => {
  const long = '我'.repeat(530) + '尾声';
  const parts = dialogueBlocks(long);
  expect(parts).toHaveLength(4);
  expect(parts.join('').replaceAll('\n','')).toBe(long);
  const html = renderReviewSheets([{number: 1, scene: 3, dialogue: long, jpeg: 'YWJj'}, {number: 5, scene: 7, dialogue: ''}]);
  expect(html.match(/<header>/g)).toHaveLength(3);
  expect(html.match(/<img/g)).toHaveLength(1);
  expect(html).toContain('第 3 场 · 第 2 / 3 页');
  expect(html).toContain('第 7 场 · 第 3 / 3 页');
  expect(html).toContain('尾声');
  expect(html).toContain('（无对白）');
});
it('rejects oversized sheets without silent truncation', () => {
  expect(() => renderReviewSheets([{number: 1, dialogue: 'a'.repeat(32001)}])).toThrow(SheetLimit);
  expect(() => renderReviewSheets(Array.from({length:501},(_,i)=>({number:i+1,scene:i+1,dialogue:''})))).toThrow(SheetLimit);
});

it('checks the same normalized form at each decoding step and preserves safe typography', () => {
  const marker = '（含链接或私密标记，此句已隐藏）';
  for (const text of ['校对 ％２Ｆ％２Ｆ资料室', '校对 %2\u200bF%2F资料室', '校对 ％２５２Ｆ％２５２Ｆ资料室']) {
    expect(printableDialogue(text)).toBe(marker);
    expect(renderReviewSheets([{number:1,dialogue:text}])).not.toContain('资料室');
  }
  expect(printableDialogue('明年收益可能增加 ５０％，请核实。')).toBe('明年收益可能增加 ５０％，请核实。');
});

it('keeps combining accents, joined emoji, flags and skin tones intact across page boundaries', () => {
  const prefix = '我'.repeat(22 * 7);
  for (const cluster of ['e\u0301', '👩‍🔧', '🇨🇳', '👍🏽']) {
    const line = prefix + '我'.repeat(21) + (cluster.startsWith('e') ? 'a' : '') + cluster + '结束';
    const parts = dialogueBlocks(line);
    expect(parts).toHaveLength(2);
    expect(parts.some(part => part.includes(cluster))).toBe(true);
    expect(parts.join('').replaceAll('\n','')).toBe(line);
  }
});
