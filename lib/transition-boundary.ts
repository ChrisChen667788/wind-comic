import { validRange, type ClipRange } from './clip-trim';
import { frameTime } from './clip-speed';
import type { EditRate } from './edit-timebase';

export const boundaryChoices = { shorten: '缩短叠化', hold: '补帧叠化', cut: '改为硬切' } as const;
export type BoundaryChoice = keyof typeof boundaryChoices;
export type BoundaryRequest = {
  left: ClipRange;
  right: ClipRange;
  frames: number;
  choice: BoundaryChoice;
  mapFull?: boolean;
};
export function boundaryPlan(request: BoundaryRequest, a: number, b: number, rate: EditRate) {
  if (
    !request ||
    !validRange(request.left, a) ||
    !validRange(request.right, b) ||
    !Number.isSafeInteger(request.frames) ||
    request.frames < 1 ||
    request.frames > 60 ||
    typeof request.choice !== 'string' ||
    !Object.hasOwn(boundaryChoices, request.choice)
  )
    return null;
  const { left, right, frames, choice } = request;
  const first = left.end - left.start,
    second = right.end - right.start;
  // Keep one clean frame on each side of a dissolve. A true cut has no overlap.
  const available = Math.min(first, second) - 1;
  const overlap = choice === 'cut' ? 0 : choice === 'hold' ? frames : Math.min(available, frames);
  const before = Math.max(0, overlap + 1 - first),
    after = Math.max(0, overlap + 1 - second);
  const offset = first + before - overlap;
  const output = offset + second + after;
  if (output > 3600 || frameTime(output, rate) > 120.05) return null;
  return { first, second, available, overlap, before, after, offset, output, short: available < frames };
}
