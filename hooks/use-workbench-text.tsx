'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useLocale } from './use-locale';
import { workbenchText, type WorkbenchKey } from '@/lib/workbench-strings';

import type { Locale } from '@/lib/i18n';

const LocaleContext = createContext<Locale>('zh-CN');

export function useWorkbenchLocale() {
  return useContext(LocaleContext);
}

type Translate = (key: WorkbenchKey) => string;
const WorkbenchContext = createContext<Translate>(key => key);

// A single language subscription per root, even with hundreds of shot controls.
export function WorkbenchTextProvider({ children }: { children: ReactNode }) {
  const { locale } = useLocale();
  const translate = useMemo<Translate>(() => key => workbenchText(locale, key), [locale]);
  return (
    <LocaleContext.Provider value={locale}>
      <WorkbenchContext.Provider value={translate}>{children}</WorkbenchContext.Provider>
    </LocaleContext.Provider>
  );
}

export function useWorkbenchText() {
  return useContext(WorkbenchContext);
}

// Server pages keep fetching data on the server and only send fixed UI keys here.
export function WorkbenchLabel({ label }: { label: WorkbenchKey }) {
  const uiText = useWorkbenchText();
  return uiText(label);
}
