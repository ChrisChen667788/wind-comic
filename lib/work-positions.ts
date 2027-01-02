import type { BoardCheck } from './board-lock';
export type NextAction = 'board' | 'lock' | 'check' | 'video' | 'review' | 'done';
export type WorkPosition = {
  id: string;
  title: string;
  episode: number | null;
  shot: number | null;
  removed: boolean;
  total: number;
  remaining: number;
  next: number | null;
  action: NextAction;
  editable: boolean;
};
export function shotNumbers(shots: unknown): number[] {
  if (!Array.isArray(shots)) return [];
  const numbers = shots.map((s, i) => s?.shotNumber ?? i + 1);
  if (
    numbers.some((n) => !Number.isSafeInteger(n) || n <= 0 || n > 2147483647) ||
    new Set(numbers).size !== numbers.length
  )
    return [];
  return numbers;
}
export function nextAction(row?: BoardCheck): NextAction {
  if (!row || row.state === 'missing') return 'board';
  if (row.state === 'changed') return 'check';
  if (row.state !== 'locked') return 'lock';
  if (row.videos.some((v) => v.reviewed && !v.blocked)) return 'done';
  return row.videos.some((v) => !v.blocked) ? 'review' : 'video';
}
export function workProgress(numbers: number[], checks: BoardCheck[], last: number) {
  const map = new Map(checks.map((c) => [c.number, c]));
  const pending = numbers.filter((n) => nextAction(map.get(n)) !== 'done');
  const removed = !numbers.includes(last);
  const next = pending.includes(last) ? last : (pending[0] ?? null);
  const shot = removed ? (next ?? numbers[0] ?? null) : last;
  return {
    shot,
    removed,
    next,
    action: next === null ? ('done' as const) : nextAction(map.get(next)),
    total: numbers.length,
    remaining: pending.length,
  };
}
export function workHref(id: string, shot: number | null) {
  return '/projects/' + encodeURIComponent(id) + (shot ? '#series-shot-' + shot : '');
}
