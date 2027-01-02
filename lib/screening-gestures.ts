export type TouchPoint = { x: number; y: number; time: number; id: number };
export function swipeDirection(from: TouchPoint | null, to: TouchPoint) {
  if (!from || from.id !== to.id) return 0;
  const dx = to.x - from.x,
    dy = to.y - from.y,
    duration = to.time - from.time;
  if (
    !Number.isFinite(dx + dy + duration) ||
    Math.abs(dx) < 54 ||
    Math.abs(dx) < 2 * Math.abs(dy) ||
    duration < 0 ||
    duration > 850
  )
    return 0;
  return dx < 0 ? 1 : -1;
}
export type ReviewMark = { index: number; ms: number };
export function appendMark(marks: ReviewMark[], index: number, seconds: number) {
  if (!Number.isSafeInteger(index) || index < 0 || !Number.isFinite(seconds) || seconds < 0) return marks;
  const ms = Math.round(seconds * 1000);
  if (!Number.isSafeInteger(ms) || marks.some((m) => m.index === index && m.ms === ms)) return marks;
  return [...marks, { index, ms }];
}
export function screenTime(ms: number) {
  const minutes = Math.floor(ms / 60000),
    seconds = Math.floor(ms / 1000) % 60;
  return (
    [minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':') +
    '.' +
    String(ms % 1000).padStart(3, '0')
  );
}
