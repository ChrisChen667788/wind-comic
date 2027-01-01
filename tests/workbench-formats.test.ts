import { describe, expect, it } from 'vitest';
import { workbenchFormats, workbenchFormatter } from '@/lib/workbench-formats';

describe('localized workbench labels', () => {
  it('keeps all named fields in every language, permitting a different order', () => {
    const fields = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const [key, row] of Object.entries(workbenchFormats)) {
      expect(row, key).toHaveLength(6);
      for (const text of row) {
        expect(text.trim(), key).toBeTruthy();
        expect(fields(text), key).toEqual(fields(row[0]));
      }
    }
  });

  it('uses the requested locale and preserves literal placeholders inside project text', () => {
    const name = '甲 $& {name} {shot}';
    const locales = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'ru'] as const;
    expect(locales.map(locale => workbenchFormatter(locale)('shot', { shot: 5 }))).toEqual([
      '镜头 5', '鏡頭 5', 'Shot 5', 'ショット5', '샷 5', 'План 5',
    ]);
    for (const locale of locales) {
      const label = workbenchFormatter(locale)('propSize', { name, width: '1.25', height: '0.50', depth: '2.10' });
      for (const value of [name, '1.25', '0.50', '2.10']) expect(label).toContain(value);
    }
  });
});
