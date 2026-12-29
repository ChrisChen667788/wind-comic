export const rightsUses = ['internal', 'public', 'commercial'] as const;
export type RightsUse = (typeof rightsUses)[number];
export const useLabels = { internal: '仅内部审片', public: '非商业公开', commercial: '允许商业发布' };
export const stateLabels = {
  missing: '未登记',
  changed: '素材已替换',
  expired: '授权已到期',
  limited: '用途不符',
  ok: '登记有效',
};
export type RightsState = keyof typeof stateLabels;
export type RightsRow = {
  ref: string;
  fingerprint: string;
  name: string;
  kind: string;
  shot?: number;
  slot: number;
  revision: number;
  state: RightsState;
  source?: string;
  scope?: RightsUse;
  expires?: string;
};
export type RightsReport = {
  purpose: RightsUse;
  today: string;
  editable: boolean;
  rows: RightsRow[];
  pending: number;
};
export function validUse(s: unknown): s is RightsUse {
  return rightsUses.some((v) => v === s);
}
export function validExpiry(s: unknown): s is string {
  if (s === '') return true;
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const date = new Date(s + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === s;
}
export function rightsState(
  today: string,
  purpose: RightsUse,
  fingerprint: string,
  saved?: { fingerprint: string; scope: RightsUse; expires: string },
): RightsState {
  if (!saved) return 'missing';
  if (saved.fingerprint !== fingerprint) return 'changed';
  if (!validExpiry(saved.expires) || (saved.expires && saved.expires < today)) return 'expired';
  if (!validUse(saved.scope) || rightsUses.indexOf(saved.scope) < rightsUses.indexOf(purpose))
    return 'limited';
  return 'ok';
}
