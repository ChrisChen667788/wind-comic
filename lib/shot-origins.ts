export const originLabels = {
  pending: '待核',
  live: '实拍',
  restored: '历史复原',
  imagined: '创意演绎',
} as const;
export type Origin = keyof typeof originLabels;
export function isOrigin(v: unknown): v is Origin {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(originLabels, v);
}
export type ShotOrigin = {
  ref: string;
  source: string | null;
  shot: number;
  kind: 'storyboard' | 'video';
  slot: number;
  version: number;
  origin: Origin;
  revision: number;
  // A project owner can compare classifications without revealing other episode metadata.
  related: Origin[];
};
export type ShotOrigins = { entries: ShotOrigin[]; editable: boolean };
