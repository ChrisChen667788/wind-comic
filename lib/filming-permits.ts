import type { RightsRow, RightsUse } from './asset-rights';
export const permitLabels = {
  pending: '拍摄待核',
  allowed: '获准拍摄',
  exempt: '无需许可',
  denied: '禁止拍摄',
  expired: '拍摄许可过期',
  stale: '许可需重核',
};
export type PermitState = keyof typeof permitLabels;
export type PermitSpec = {
  status: 'allowed' | 'exempt' | 'denied' | 'pending';
  expires: string;
  record: string;
};
export type PermitRow = RightsRow & {
  version: number;
  permit: PermitState;
  permitRevision: number;
  deadline: string;
  record?: string;
};
export type PermitReport = { today: string; rows: PermitRow[]; editable: boolean; purpose: RightsUse };
export function permitTiming(row: PermitRow, today: string, days: number) {
  const dates = [
    ...(row.state !== 'changed' && row.expires ? [row.expires] : []),
    ...((row.permit === 'allowed' || row.permit === 'expired') && row.deadline ? [row.deadline] : []),
  ].sort();
  const next = dates.find((d) => d >= today) ?? dates[0];
  const remaining = next ? Math.round((Date.parse(next) - Date.parse(today)) / 86400000) : null;
  const due = remaining !== null && remaining >= 0 && remaining <= days;
  const blocked = row.state !== 'ok' || !['allowed', 'exempt'].includes(row.permit);
  return { remaining, due, blocked };
}
