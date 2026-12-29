// Existing angle references retain their order. New uses are explicit and cannot displace a face.
export const purposeLabels = { costume: '服饰', back: '背面', expression: '表情', pose: '姿势' } as const;
export type RefPurpose = keyof typeof purposeLabels;
export const standardSlots = 3;
export const purposeOrder = Object.keys(purposeLabels) as RefPurpose[];
export const legacyRoles = ['frontal', 'side', 'three_quarter', 'primary', 'detail'] as const;
export type RefRole = (typeof legacyRoles)[number] | RefPurpose;
const rank = (role: unknown) => {
  const n = purposeOrder.indexOf(role as RefPurpose);
  return n < 0 ? purposeOrder.length : n;
};
export function orderReferences<T extends { role?: unknown }>(refs: readonly T[]) {
  return [...refs].sort((a, b) => rank(a?.role) - rank(b?.role));
}
export function canAddReference(refs: readonly { role: unknown }[], role: unknown) {
  if (refs.length < standardSlots) return true;
  // Existing clients still get the original three generic angle slots. A fourth slot is
  // available only when each of the four dedicated purposes is represented once.
  const roles = new Set([...refs.map((r) => r.role), role]);
  return refs.length === standardSlots && purposeOrder.every((key) => roles.has(key));
}
export function referencePlan<T extends { role?: unknown; url: string }>(
  face: string,
  refs: readonly T[],
  capacity: number,
) {
  const all = [{ role: 'face', url: face }, ...orderReferences(refs)];
  const seen = new Set<string>();
  const unique = all.filter((r) => {
    if (!r.url || seen.has(r.url)) return false;
    seen.add(r.url);
    return true;
  });
  const limit = Number.isFinite(capacity) ? Math.max(0, Math.floor(capacity)) : 0;
  return { used: unique.slice(0, limit), omitted: unique.slice(limit) };
}
