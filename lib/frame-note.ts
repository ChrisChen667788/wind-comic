export type FrameRegion = { x: number; y: number; w: number; h: number };
export function validFrameRegion(v: unknown): v is FrameRegion {
  if (!v || typeof v !== 'object') return false;
  const { x, y, w, h } = v as FrameRegion;
  return (
    [x, y, w, h].every(Number.isInteger) &&
    x >= 0 &&
    y >= 0 &&
    w >= 1 &&
    h >= 1 &&
    x + w <= 100 &&
    y + h <= 100
  );
}
export type PinnedFrame = {
  shot: number;
  version: number;
  ordinal: number;
  count: number;
  seconds: number;
  base: string;
  pts: number;
  image: string;
  revision: string;
  binding?: string;
};
export type FrameNote = {
  id: string;
  frame: PinnedFrame;
  area: FrameRegion;
  request: string;
  created: string;
};
