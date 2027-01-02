import type { FrameRegion } from './frame-note';
export type PairKey = { location: string; revision: number; board: string };
export type BoardChoice = { board: string; shot: number; slot: number; version: number };
export type PairAnchor = PairKey & BoardChoice & { title: string; binding: string };
export type StructureNote = PairAnchor & {
  id: string;
  reference: FrameRegion;
  render: FrameRegion;
  comment: string;
  created: string;
};
export type LandmarkMenu = {
  places: { location: string; revision: number; title: string }[];
  boards: BoardChoice[];
  notes: StructureNote[];
  editable: boolean;
};
export type LandmarkPair = { anchor: PairAnchor; reference: string; render: string };
export function regionAt(x: number, y: number): FrameRegion {
  const start = (v: number) => Math.max(0, Math.min(90, Math.round(v) - 5));
  return { x: start(x), y: start(y), w: 10, h: 10 };
}
