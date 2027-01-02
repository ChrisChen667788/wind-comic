import { LOCALES } from './i18n';
import { PROJECT_ASPECTS } from './video-aspect';

const languages = ['auto', 'zh', 'en', 'ja', 'ko', 'ru', 'es', 'fr', 'de', 'pt'];
const values: Record<string, readonly unknown[]> = {
  locale: LOCALES,
  theme: ['auto', 'dark', 'light'],
  production: languages,
  aspect: PROJECT_ASPECTS,
  scriptLanguage: languages,
  sketchLock: [true, false],
};
export const preferencesLimit = 4096;
const keys = [
  'qfmj-locale',
  'app_settings',
  'windcomic.systemLanguage.v1',
  'windcomic.createPrefs.v1',
] as const;
type Local = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Choices = Record<string, string | boolean>;
const invalid = () => new Error('Invalid preferences');
function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw invalid();
  return v as Record<string, unknown>;
}
function approved(data: Record<string, unknown>): Choices {
  const out: Choices = {};
  for (const key of Object.keys(values)) {
    const v = data[key];
    if (
      Object.hasOwn(data, key) &&
      (typeof v === 'string' || typeof v === 'boolean') &&
      values[key].includes(v)
    )
      out[key] = v;
  }
  return out;
}
function parseObject(raw: string | null) {
  return raw === null ? {} : object(JSON.parse(raw));
}
function read(storage: Local) {
  return keys.map((key) => storage.getItem(key));
}
function choices(raw: (string | null)[]): Choices {
  const [, settings, production, prefs] = raw,
    create = parseObject(prefs);
  const app = parseObject(settings);
  return approved({
    locale: raw[0],
    theme: app.theme,
    production,
    aspect: create.aspect,
    scriptLanguage: create.scriptLanguage,
    sketchLock: create.sketchLock,
  });
}
function encode(data: Choices) {
  if (!Object.keys(data).length) throw invalid();
  return JSON.stringify({ format: 'wind-comic.preferences', version: 1, preferences: data }, null, 2);
}
export function exportPreferences(storage: Local) {
  return encode(choices(read(storage)));
}
function decode(text: string) {
  if (text.length > preferencesLimit || new TextEncoder().encode(text).length > preferencesLimit)
    throw invalid();
  const doc = object(JSON.parse(text));
  if (doc.format !== 'wind-comic.preferences' || doc.version !== 1 || Object.keys(doc).length !== 3)
    throw invalid();
  const input = object(doc.preferences),
    data = approved(input);
  if (!Object.keys(input).length || Object.keys(data).length !== Object.keys(input).length) throw invalid();
  return data;
}
type Snapshot = (string | null)[];
export class RollbackFailed extends Error {}
// Compare the four original rows before writing, including fields intentionally excluded from export.
function replace(storage: Local, from: Snapshot, to: Snapshot) {
  const now = read(storage);
  if (now.some((v, i) => v !== from[i])) throw invalid();
  const set = (i: number, v: string | null) =>
    v === null ? storage.removeItem(keys[i]) : storage.setItem(keys[i], v);
  const written: number[] = [];
  try {
    for (const [i, v] of to.entries())
      if (v !== from[i]) {
        set(i, v);
        written.push(i);
        if (storage.getItem(keys[i]) !== v) throw invalid();
      }
  } catch {
    let failed = false;
    for (const i of written.reverse()) {
      try {
        set(i, from[i]);
        if (storage.getItem(keys[i]) !== from[i]) failed = true;
      } catch {
        failed = true;
      }
    }
    if (failed) throw new RollbackFailed();
    throw invalid();
  }
}
export function previewPreferences(text: string, storage: Local) {
  const incoming = decode(text),
    before = read(storage),
    current = choices(before),
    after = before.slice();
  if (typeof incoming.locale === 'string') after[0] = incoming.locale;
  if (incoming.locale || incoming.theme) {
    const settings = parseObject(before[1]);
    if (incoming.locale) settings.language = incoming.locale;
    if (incoming.theme) settings.theme = incoming.theme;
    after[1] = JSON.stringify(settings);
  }
  if (typeof incoming.production === 'string') after[2] = incoming.production;
  const create = parseObject(before[3]);
  for (const key of ['aspect', 'scriptLanguage', 'sketchLock'])
    if (key in incoming) {
      create[key] = incoming[key];
      after[3] = JSON.stringify(create);
    }
  return {
    rows: Object.entries(incoming).map(([key, value]) => ({ key, value, previous: current[key] })),
    apply() {
      replace(storage, before, after);
      return () => replace(storage, after, before);
    },
  };
}
