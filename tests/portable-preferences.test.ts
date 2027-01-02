import { expect, it } from 'vitest';
import { previewPreferences, exportPreferences, RollbackFailed } from '@/lib/portable-preferences';
import { loadCreatePrefs } from '@/lib/create-prefs';
import { LOCALES } from '@/lib/i18n';
const app = 'app_settings',
  prefs = 'windcomic.createPrefs.v1',
  lang = 'qfmj-locale',
  prod = 'windcomic.systemLanguage.v1';
function mock() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, v: string) => {
      data.set(key, v);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
}
function file(preferences: unknown) {
  return JSON.stringify({ format: 'wind-comic.preferences', version: 1, preferences });
}
const valid = {
  theme: 'dark',
  locale: 'ja',
  aspect: '9:16',
  scriptLanguage: 'ru',
  production: 'en',
  sketchLock: false,
};
it('selects only six fields without enumerating or reading unrelated rows', () => {
  const st = mock();
  st.setItem(lang, 'ja');
  st.setItem(prod, 'en');
  st.setItem(
    app,
    JSON.stringify({
      theme: 'dark',
      privacy: { name: 'omit' },
      contact: 'omit',
      notifications: { email: true },
    }),
  );
  st.setItem(
    prefs,
    JSON.stringify({
      style: 'omit',
      cameraDefault: 'omit',
      editStyle: 'omit',
      aspect: '9:16',
      scriptLanguage: 'ru',
      sketchLock: false,
    }),
  );
  st.setItem('other', 'omit');
  const seen: string[] = [];
  const out = exportPreferences({
    ...st,
    getItem: (key) => {
      seen.push(key);
      return st.getItem(key);
    },
  });
  expect(seen).toEqual([lang, app, prod, prefs]);
  expect(JSON.parse(out)).toEqual(JSON.parse(file(valid)));
  expect(out).not.toContain('omit');
});
it('never exports custom values even under known names', () => {
  const st = mock();
  st.setItem(app, JSON.stringify({ theme: 'private.invalid' }));
  st.setItem(lang, 'en?name=abc');
  st.setItem(prod, 'custom');
  st.setItem(prefs, JSON.stringify({ aspect: '16:9', sketchLock: 'false', scriptLanguage: 'memo' }));
  expect(JSON.parse(exportPreferences(st)).preferences).toEqual({ aspect: '16:9' });
});
it.each(LOCALES)('copy %s with undo restoring exact raw state', (locale) => {
  const st = mock();
  st.setItem(app, '{ "privacy": { "showActivity": false } }');
  st.setItem(prefs, '{"style":"local","sketchLock":true}');
  const before = new Map(st.data);
  const review = previewPreferences(file({ ...valid, locale }), st);
  expect(st.data).toEqual(before);
  expect(review.rows.find((r) => r.key === 'sketchLock')).toMatchObject({ previous: true, value: false });
  const undo = review.apply();
  expect(JSON.parse(st.getItem(app)!)).toEqual({
    privacy: { showActivity: false },
    theme: 'dark',
    language: locale,
  });
  expect(loadCreatePrefs(st)).toEqual({
    style: 'local',
    sketchLock: false,
    aspect: '9:16',
    scriptLanguage: 'ru',
  });
  expect(st.getItem(lang)).toBe(locale);
  expect(st.getItem(prod)).toBe('en');
  undo();
  expect(st.data).toEqual(before);
});
it.each([
  {},
  [],
  null,
  { theme: 'system' },
  { locale: 'de' },
  { production: 'xx' },
  { scriptLanguage: 'secret' },
  { aspect: '2.35:1' },
  { theme: 'auto', token: 'redacted' },
  { sketchLock: 'true' },
  { sketchLock: 0 },
  { theme: ['light'] },
  { locale: 'zh-cn' },
  { constructor: 'test' },
])('rejects unknown or invalid selections %#', (v) => {
  expect(() => previewPreferences(file(v), mock())).toThrow();
});
it.each([
  'x',
  file(valid).replace('1,', '2,'),
  file(valid).replace('preferences', 'preference'),
  file(valid).replace('{"theme"', '{"__proto__":{},"theme"'),
  file(valid).replace('{"format"', '{"extra":false,"format"'),
  file(valid) + ' '.repeat(4097),
])('rejects invalid envelope %#', (raw) => {
  expect(() => previewPreferences(raw, mock())).toThrow();
});
it('refuses empty or malformed source rows', () => {
  const st = mock();
  expect(() => exportPreferences(st)).toThrow();
  st.setItem(prefs, 'null');
  expect(() => previewPreferences(file(valid), st)).toThrow();
});
it('prevents stale preview or undo from overwriting another edit', () => {
  const st = mock(),
    first = previewPreferences(file(valid), st);
  st.setItem(lang, 'ko');
  expect(() => first.apply()).toThrow();
  const undo = previewPreferences(file(valid), st).apply();
  st.setItem(prefs, '{}');
  expect(undo).toThrow();
  expect(st.getItem(prefs)).toBe('{}');
});
it.each([lang, app, prod, prefs])('rolls back quota failure at %s', (key) => {
  const st = mock();
  st.setItem(lang, 'ru');
  const attempt = previewPreferences(file(valid), {
    ...st,
    setItem: (k, v) => {
      if (k === key) throw Error();
      st.setItem(k, v);
    },
  });
  expect(() => attempt.apply()).toThrow();
  expect(Array.from(st.data)).toEqual([[lang, 'ru']]);
});
it('surfaces an incomplete rollback', () => {
  const st = mock();
  const attempt = previewPreferences(file(valid), {
    ...st,
    setItem: (k, v) => {
      if (k === app) throw Error();
      st.setItem(k, v);
    },
    removeItem: () => {
      throw Error();
    },
  });
  expect(() => attempt.apply()).toThrow(RollbackFailed);
});
