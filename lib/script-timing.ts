import type { Breakdown } from './script-intent';
import { estimateSpeechSec } from './tts-prosody';

type Source = Extract<Breakdown, { ok: true }>;
export const secondsLabel = (ticks: number) => Number((ticks / 100).toFixed(2)) + ' 秒';
const ticks = (seconds: number) => Math.round(seconds * 100);

/** Edit worksheet only. All sums and cuts are integer centiseconds. No text is returned. */
export function planScriptTiming(script: Source, seconds: number, target?: number, closing = 0) {
  if (
    !Number.isFinite(seconds) ||
    seconds < 1 ||
    seconds > 120 ||
    (target !== undefined && (!Number.isInteger(target) || target < 1 || target > 99999)) ||
    !Number.isFinite(closing) ||
    closing < 0 ||
    closing > 600 ||
    (closing > 0 && closing < 0.1)
  )
    throw new RangeError('请检查目标或片尾预留秒数。');
  const nominal = ticks(seconds);
  const card = ticks(closing);
  const rows = script.shots.map((shot) => {
    const text = shot.dialogue || '';
    const closingShot =
      !text && /^(片尾(?:卡|提示|字幕)?|结束卡|尾卡|end card)(?:\s|[:：]|$)/i.test(shot.action);
    const punctuation = text.match(/[，,、；;：:。.!！?？…—]+/g) || [];
    const spokenText = text.replace(/[，,、；;：:。.!！?？…—]+/g, ' ');
    const estimate = estimateSpeechSec(spokenText);
    // A fallback for scripts that the existing multilingual estimator cannot time.
    const unsupported = text && !estimate;
    const speech = text ? Math.max(1, ticks(estimate || Array.from(text).length / 4)) : 0;
    const pause = text ? 25 + punctuation.reduce((n, s) => n + (/[。.!！?？…]/.test(s) ? 35 : 18), 0) : 0;
    const action = !text && !closingShot ? Math.min(nominal, 200) : 0;
    const end = closingShot ? nominal : 0;
    const minimum = speech + pause + action + end;
    const planned = Math.max(nominal, minimum);
    return {
      scene: shot.scene,
      shot: shot.shotNumber,
      line: shot.line,
      speech,
      pause,
      action,
      end,
      minimum,
      planned,
      spare: planned - minimum,
      extend: planned - nominal,
      rough: !!unsupported,
    };
  });
  const sum = (key: 'speech' | 'pause' | 'action' | 'end' | 'minimum' | 'planned' | 'spare') =>
    rows.reduce((n, row) => n + row[key], 0);
  const initial = sum('planned') + card;
  const minimum = sum('minimum') + card;
  const goal = target === undefined ? initial : ticks(target);
  const reducible = initial - minimum;
  const reduction = Math.min(Math.max(initial - goal, 0), reducible);
  let seen = 0,
    previous = 0,
    elapsed = 0;
  const conflicts = new Set<number>();
  const proposed = rows.map((row) => {
    seen += row.spare;
    const total = reducible ? Math.round((seen * reduction) / reducible) : 0;
    const cut = total - previous;
    previous = total;
    const duration = row.planned - cut;
    elapsed += duration;
    const over = elapsed > goal - card;
    if (over) conflicts.add(row.scene);
    return { ...row, cut, duration, over };
  });
  return {
    unit: 'centiseconds',
    nominal,
    target: target === undefined ? null : goal,
    initial,
    minimum,
    reducible,
    speech: sum('speech'),
    pause: sum('pause'),
    action: sum('action'),
    end: sum('end') + card,
    additionalCard: card,
    reduction,
    total: elapsed + card,
    shortfall: Math.max(0, minimum - goal),
    conflicts: [...conflicts],
    rows: proposed,
  } as const;
}
