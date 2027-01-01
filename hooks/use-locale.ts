'use client';

import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { LOCALES, normalizeLocale, getTranslations, type Locale } from '@/lib/i18n';

const KEY = 'qfmj-locale';
const EVT = 'qfmj-locale-change';
// Storage may be disabled in an embedded browser. Keep a selection for this tab in that case.
let tabPreference: Locale | undefined;

function readPreference(): Locale {
  if (tabPreference) return tabPreference;
  try {
    const saved = window.localStorage.getItem(KEY);
    if (saved && LOCALES.includes(saved as Locale)) return saved as Locale;
  } catch { /* Browser denied access. The language switcher is still available. */ }
  return normalizeLocale(window.navigator.language);
}

export function useLocale() {
  // Match the static root during SSR and hydration, then sync before React's next paint.
  const [locale, setLocaleState] = useState<Locale>('zh-CN');

  useLayoutEffect(() => {
    function sync() {
      const next = readPreference();
      if (document.documentElement.lang !== next) document.documentElement.lang = next;
      setLocaleState(next);
    }
    function onStorage(event: StorageEvent) {
      if (event.key !== KEY && event.key !== null) return;
      tabPreference = undefined;
      sync();
    }
    sync();
    window.addEventListener(EVT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(EVT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setLocale = useCallback((next: Locale) => {
    const norm = normalizeLocale(next);
    try {
      window.localStorage.setItem(KEY, norm);
      tabPreference = undefined;
    } catch {
      tabPreference = norm;
    }
    window.dispatchEvent(new CustomEvent(EVT, { detail: norm }));
  }, []);

  const t = useMemo(() => getTranslations(locale), [locale]);
  return { locale, setLocale, t };
}
