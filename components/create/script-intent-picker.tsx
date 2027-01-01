'use client';

import { useWorkbenchLocale } from '@/hooks/use-workbench-text';
import { creationGuideLabels, scriptPreviewLine, scriptPreviewReason } from '@/lib/creation-guide-labels';
import { intentNames, lockedIntent, type Breakdown, type ScriptIntent } from '@/lib/script-intent';

type Props = {
  mode: ScriptIntent;
  change: (mode: ScriptIntent) => void;
  preview?: Breakdown;
  seconds: number;
  drafts: number;
};
export function ScriptIntentPicker({ mode, change, preview, seconds, drafts }: Props) {
  const locale = useWorkbenchLocale();
  const t = creationGuideLabels(locale);
  return (
    <fieldset className="my-3 min-w-0 rounded-lg border border-white/10 p-3 text-xs leading-relaxed">
      <legend className="px-1">{t('intent')}</legend>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(intentNames) as ScriptIntent[]).map((value) => (
          <label
            key={value}
            className={
              'inline-flex min-h-9 cursor-pointer items-center gap-1 rounded border px-2 ' +
              (mode === value ? 'border-amber-300/60 text-amber-200' : 'border-white/15')
            }
          >
            <input
              type="radio"
              name="script-intent"
              value={value}
              checked={mode === value}
              onChange={() => change(value)}
              className="accent-amber-300"
            />
            {t(value)}
          </label>
        ))}
      </div>
      <div aria-live="polite" className="mt-2 break-words">
        {lockedIntent(mode) ? (
          <>
            <p>
              {t(mode === 'preserve' ? 'preserveHint' : 'splitHint')} {t('syntax')}
            </p>
            {preview?.ok ? (
              <>
                <p className="mt-1 text-amber-200">
                  {t('estimate', {
                    shots: preview.shots.length,
                    spoken: preview.spoken,
                    seconds: Math.round(preview.shots.length * seconds),
                  })}
                </p>
                <p>{t('lockedCost', { shots: preview.shots.length })}</p>
                <details className="mt-1">
                  <summary className="cursor-pointer underline">{t('review')}</summary>
                  <ol className="max-h-48 overflow-y-auto">
                    {preview.shots.map((s) => (
                      <li key={s.shotNumber} className="border-t border-white/10 py-1">
                        {scriptPreviewLine(locale, s)}
                      </li>
                    ))}
                  </ol>
                </details>
              </>
            ) : (
              <p className="text-amber-200">{preview && scriptPreviewReason(locale, preview.reason)}</p>
            )}
          </>
        ) : (
          <p>
            {t(mode === 'auto' ? 'autoHint' : 'adaptHint')}{' '}
            {t('creativeCost', { drafts: drafts > 1 ? t('compareDrafts', { count: drafts }) : '' })}
          </p>
        )}
      </div>
    </fieldset>
  );
}
