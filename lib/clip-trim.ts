import type { ClipColor } from './clip-color';
import type { EditRate } from './edit-timebase';
export type TrimSource = { ref: string; revision: string; shot: number; slot: number; issue: string };
export type TrimInfo = { frames: number; rate: EditRate; sound: boolean; stamp: string };
export type ClipRange = { start: number; end: number };
export type TrimPreview = TrimInfo & ClipRange & { first: string; last: string; color: ClipColor };
export function validRange(input: unknown, total: number): input is ClipRange {
  const r = input as ClipRange;
  return (
    !!r &&
    Number.isSafeInteger(total) &&
    total > 0 &&
    Number.isSafeInteger(r.start) &&
    Number.isSafeInteger(r.end) &&
    r.start >= 0 &&
    r.end > r.start &&
    r.end <= total
  );
}
export function trimSnap(frame: number, points: number[], distance = 2) {
  const eligible = points
    .filter((p) => Number.isSafeInteger(p) && Math.abs(p - frame) <= distance)
    .sort((a, b) => Math.abs(a - frame) - Math.abs(b - frame) || a - b);
  return eligible[0] ?? frame;
}
