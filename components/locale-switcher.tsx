'use client';

/**
 * v5.0 — 语言切换器.
 *
 * 下拉选择界面语言，即时切换 (走 useLocale, localStorage 持久化 + 广播).
 */

import { useId, useRef, useState } from 'react';
import { Globe, Check, CaretDown as ChevronDown } from '@phosphor-icons/react';
import { useLocale } from '@/hooks/use-locale';
import { LOCALES, LOCALE_LABELS } from '@/lib/i18n';

export function LocaleSwitcher({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale, t } = useLocale();
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const label = [t.settings.language, LOCALE_LABELS[locale]].join(' · ');
  const [open, setOpen] = useState(false);

  return (
    <div
      className="relative"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        type="button"
        ref={trigger}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
        className="px-2.5 py-1.5 text-[11px] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] text-[var(--muted)] hover:text-white hover:border-[var(--border-hover,var(--border))] transition-colors"
        title={label}
      >
        <Globe className="w-3.5 h-3.5" />
        {!compact && <span>{LOCALE_LABELS[locale]}</span>}
        <ChevronDown className="w-3 h-3 opacity-60" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} aria-hidden="true" />
          <div id={panelId} className={`absolute ${compact ? "left-0" : "right-0"} mt-1 w-36 z-30 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-1 shadow-xl`}>
            {LOCALES.map((l) => (
              <button
                key={l}
                type="button"
                lang={l}
                aria-pressed={l === locale}
                onClick={() => { setLocale(l); setOpen(false); trigger.current?.focus(); }}
                className="w-full text-left px-2.5 py-1.5 rounded-md text-[11px] text-white/80 hover:bg-white/10 inline-flex items-center justify-between gap-2"
              >
                {LOCALE_LABELS[l]}
                {l === locale && <Check className="w-3 h-3 text-emerald-400" />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
