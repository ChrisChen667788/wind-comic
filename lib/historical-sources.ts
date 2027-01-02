export type EvidenceTarget = {
  kind: 'line' | 'reconstruction';
  shot: number;
  label: string;
  binding: string;
};
export type Citation = {
  id: string;
  revision: number;
  location: string;
  placeRevision: number;
  era: string;
  source: string;
  locator: string;
  target: string;
  shot: number;
  kind: EvidenceTarget['kind'];
  verified: boolean;
};
export type EvidenceIndex = {
  places: { location: string; revision: number; title: string }[];
  targets: EvidenceTarget[];
  citations: Citation[];
  editable: boolean;
  canVerify: boolean;
};
export const citationStates = { pending: '未核实', checked: '已审校', stale: '待复核' };
export function citationState(item: Citation, data: EvidenceIndex) {
  if (
    !data.places.some((p) => item.location === p.location && item.placeRevision === p.revision) ||
    !data.targets.some((t) => t.binding === item.target)
  )
    return 'stale';
  return item.verified ? 'checked' : 'pending';
}
