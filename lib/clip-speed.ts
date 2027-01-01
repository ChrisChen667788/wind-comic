import { rates } from './edit-timebase';
import type { EditRate } from './edit-timebase';
import type { TrimInfo } from './clip-trim';

export const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
export type SpeedPoint = { frame: number; speed: number };
export type SpeedPlan = { points: SpeedPoint[]; audio: 'follow' | 'mute' };
export type SpeedSnapshot = { revision: string; plan: SpeedPlan | null; changed: boolean };
export type SpeedSource = Pick<TrimInfo, 'frames' | 'sound' | 'rate'>;
export function frameTime(frame: number, rate: EditRate) {
  const [n, d] = rate.split('/').map(Number);
  return (frame * d) / n;
}
export function speedSchedule(input: unknown, source: SpeedSource) {
  const p = input as SpeedPlan;
  if (
    !Array.isArray(p?.points) ||
    !p.points.length ||
    p.points.length > 12 ||
    p.points[0]?.frame !== 0 ||
    !['follow', 'mute'].includes(p.audio) ||
    (p.audio === 'follow' && !source.sound) ||
    !Object.hasOwn(rates, source.rate) ||
    typeof source.sound !== 'boolean' ||
    !Number.isSafeInteger(source.frames) ||
    source.frames < 1 ||
    source.frames > 3600
  )
    return null;
  const steps: { start: number; end: number; from: number; to: number; speed: number }[] = [];
  let elapsed = 0,
    frames = 0;
  for (const [i, point] of p.points.entries()) {
    const start = point?.frame,
      end = i + 1 < p.points.length ? p.points[i + 1]?.frame : source.frames;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end > source.frames ||
      start >= end ||
      !speeds.some((s) => s === point.speed)
    )
      return null;
    if (p.points.length > 1 && end - start < 4) return null;
    elapsed += (end - start) / point.speed;
    const next = Math.round(elapsed);
    if (next <= frames || next > 3600 || frameTime(next, source.rate) > 120.05) return null;
    steps.push({ start, end, from: frames, to: next, speed: point.speed });
    frames = next;
  }
  const plan: SpeedPlan = { audio: p.audio, points: steps.map((s) => ({ frame: s.start, speed: s.speed })) };
  return { steps, frames, plan };
}
