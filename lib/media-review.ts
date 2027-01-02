export const mediaAreas = {
  composed: '成片',
  exports: '导出',
  media: '中间素材',
  storage: '持久素材',
} as const;
export type MediaArea = keyof typeof mediaAreas;
export type MediaCandidate = {
  id: string;
  area: MediaArea;
  ext: string;
  bytes: number;
  modified: number;
  lastSeen: number | null;
  days: number;
  eligibleAt: number;
};
export type HeldMedia = Pick<MediaCandidate, 'id' | 'area' | 'bytes' | 'ext'> & { releaseAt: number };
export type MediaPlan = {
  held: HeldMedia[];
  token: string;
  until: number;
  protectedCount: number;
  blocked: MediaArea[];
  items: MediaCandidate[];
};
export type Reviewed = { id: string; until: number };
export function validId(s: unknown): s is string {
  return typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
}
export function validPlan(p: MediaPlan): boolean {
  return (
    !!p &&
    validId(p.token) &&
    Number.isSafeInteger(p.until) &&
    Number.isSafeInteger(p.protectedCount) &&
    Array.isArray(p.blocked) &&
    p.blocked.every((a) => Object.hasOwn(mediaAreas, a)) &&
    Array.isArray(p.held) &&
    p.held.every(
      (i) =>
        i &&
        validId(i.id) &&
        Object.hasOwn(mediaAreas, i.area) &&
        Number.isSafeInteger(i.releaseAt) &&
        Number.isSafeInteger(i.bytes) &&
        i.bytes >= 0 &&
        /^[a-z0-9]{2,5}$/.test(i.ext),
    ) &&
    Array.isArray(p.items) &&
    p.items.every(
      (i) =>
        i &&
        validId(i.id) &&
        Object.hasOwn(mediaAreas, i.area) &&
        /^[a-z0-9]{2,5}$/.test(i.ext) &&
        [i.bytes, i.modified, i.days, i.eligibleAt].every((n) => Number.isSafeInteger(n) && n >= 0) &&
        (i.lastSeen === null || Number.isSafeInteger(i.lastSeen)),
    )
  );
}
