/**
 * v12.186 — UI i18n 扩语种:ko/ru 就位 + 未知回退 en + 真实文案。
 */
import { describe, it, expect } from 'vitest';
import { normalizeLocale, getTranslations, LOCALES, resolveLocaleFromHeader, t } from '@/lib/i18n';

describe('v12.186 · i18n locale', () => {
  it('ko/ru 识别;未知语言回退 en(俄语用户不再看全中文);空输入保持 zh-CN', () => {
    expect(normalizeLocale('ko-KR')).toBe('ko');
    expect(normalizeLocale('ru')).toBe('ru');
    expect(normalizeLocale('fr-FR')).toBe('en');   // 未知 → en(原 zh-CN)
    expect(normalizeLocale('')).toBe('zh-CN');
    expect(normalizeLocale('zh-HK')).toBe('zh-TW');
    expect(LOCALES).toContain('ko');
  });
  it('韩俄界面使用各自的文案包，按路径和按对象读取一致', () => {
    expect(getTranslations('ko').common.save).toBe('저장');
    expect(getTranslations('ru').common.save).toBe('Сохранить');
    for (const loc of LOCALES) {
      const strings = getTranslations(loc);
      expect(strings.common.create).toEqual(t(loc, 'common.create'));
      expect(strings.help.faqs[4].a).toEqual(t(loc, 'help.faqs.4.a'));
    }
  });
  it('uses the same complete dictionary for every path in both lookup APIs', () => {
    function paths(value: unknown, prefix = ''): string[] {
      if (typeof value === 'string') return [prefix];
      return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
        paths(child, prefix ? prefix + '.' + key : key));
    }
    const keys = paths(getTranslations('zh-CN')).sort();
    expect(keys.length).toBeGreaterThanOrEqual(461);
    for (const locale of LOCALES) {
      const data = getTranslations(locale);
      expect(paths(data).sort()).toEqual(keys);
      for (const key of keys) {
        const label = key.split('.').reduce<any>((o, k) => o[k], data);
        expect(label, locale + ' / ' + key).toBe(t(locale, key));
      }
    }
  });
  it('matches only complete language tags and skips unacceptable header entries', () => {
    expect(normalizeLocale('kok-IN')).toBe('en');
    expect(normalizeLocale('zh_Hant_HK')).toBe('zh-TW');
    expect(normalizeLocale('zh-Hans-HK')).toBe('zh-CN');
    expect(resolveLocaleFromHeader('ko; q=0,ru; q=0.3,en; q=0.1')).toBe('ru');
    expect(resolveLocaleFromHeader('fr, ru;q=0')).toBe('en');
  });
});
