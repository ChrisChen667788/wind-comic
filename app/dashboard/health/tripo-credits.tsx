'use client';

import { useState } from 'react';
import type { Locale, Translations } from '@/lib/i18n';
import type { ModelGrade } from '@/lib/stage-models';
import { generationCredits } from '@/lib/stage-model-generate';

interface Props {
  balance?: number;
  labels: Translations['healthPage']['tripo'];
  locale: Locale;
}

/** Local calculation against the last server API balance. Never submit a job here. */
export function TripoCredits({ balance, labels: t, locale }: Props) {
  const [fromImage, setFromImage] = useState(false);
  const [grade, setGrade] = useState<ModelGrade>('white');
  const cost = generationCredits(grade, fromImage);
  const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 6 });
  const select = 'block w-full rounded-lg bg-neutral-900 text-white px-2 py-2 mt-1 border border-white/20';
  return (
    <fieldset className="mt-3 min-w-0 text-xs text-white/80">
      <legend>{t.title}</legend>
      <div className="grid grid-cols-2 gap-2 mt-2">
        <label className="min-w-0">{t.input}
          <select className={select} value={fromImage ? 'image' : 'text'}
            onChange={e => setFromImage(e.target.value === 'image')}>
            <option value="text">{t.text}</option>
            <option value="image">{t.image}</option>
          </select>
        </label>
        <label className="min-w-0">{t.grade}
          <select className={select} value={grade} onChange={e => setGrade(e.target.value as ModelGrade)}>
            <option value="white">{t.white}</option>
            <option value="rough">{t.rough}</option>
            <option value="fine">{t.fine}</option>
          </select>
        </label>
      </div>
      <output aria-live="polite" className="block mt-2 leading-relaxed tabular-nums">
        {t.estimate} <b>{format.format(cost)}</b>
        {balance == null || !Number.isFinite(balance) || balance < 0
          ? <span className="block">{t.unknown}</span>
          : <>
            {' · '}{t.available} <b>{format.format(balance)}</b>
            {balance >= cost
              ? <span className="block text-emerald-300">{t.enough}</span>
              : <span className="block text-amber-300">{t.short} {format.format(cost - balance)}</span>}
          </>}
      </output>
    </fieldset>
  );
}
