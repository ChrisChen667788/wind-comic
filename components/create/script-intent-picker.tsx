'use client';

import { placeLabel } from '@/lib/script-document';
import { intentNames, lockedIntent, type Breakdown, type ScriptIntent } from '@/lib/script-intent';

type Props = {
  mode: ScriptIntent;
  change: (mode: ScriptIntent) => void;
  preview?: Breakdown;
  seconds: number;
  drafts: number;
};
export function ScriptIntentPicker({ mode, change, preview, seconds, drafts }: Props) {
  return (
    <fieldset className="my-3 min-w-0 rounded-lg border border-white/10 p-3 text-xs leading-relaxed">
      <legend className="px-1">原稿怎么处理？</legend>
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
            {intentNames[value]}
          </label>
        ))}
      </div>
      <div aria-live="polite" className="mt-2 break-words">
        {lockedIntent(mode) ? (
          <>
            <p>
              {mode === 'preserve'
                ? '逐行保留内容，没有角色的行按旁白处理。场景和动作也锁定。'
                : '逐行拆镜，锁定对白、说话人和顺序，可调整动作。'}{' '}
              场景用「场景：车站」，对白用「小雨：我到了」，动作另起一行加 △。
            </p>
            {preview?.ok ? (
              <>
                <p className="mt-1 text-amber-200">
                  {preview.shots.length} 镜 · {preview.spoken} 段台词 · 预计{' '}
                  {Math.round(preview.shots.length * seconds)} 秒
                </p>
                <p>
                  跳过创意扩写、导演和编剧。预计分镜图与视频各 {preview.shots.length}{' '}
                  镜。模型价格、复用与重试会影响实际费用。
                </p>
                <details className="mt-1">
                  <summary className="cursor-pointer underline">核对逐镜文本</summary>
                  <ol className="max-h-48 overflow-y-auto">
                    {preview.shots.map((s) => (
                      <li key={s.shotNumber} className="border-t border-white/10 py-1">
                        镜 {s.shotNumber} · {placeLabel(s.place)} · {s.sceneDescription} ·{' '}
                        {s.dialogue ? s.characters[0] + '：' + s.dialogue : s.action}
                      </li>
                    ))}
                  </ol>
                </details>
              </>
            ) : (
              <p className="text-amber-200">{preview?.reason}</p>
            )}
          </>
        ) : (
          <p>
            {mode === 'auto' ? '从想法起步，自动识别长剧本。' : '按原稿创作，允许改编对白、动作与场景。'}{' '}
            预计导演和编剧各一轮{drafts > 1 ? '，另比选 ' + drafts + ' 份草稿' : ''}。镜数与费用待拆镜后核对。
          </p>
        )}
      </div>
    </fieldset>
  );
}
