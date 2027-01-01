export const productionMethods = {
  capture: '实拍',
  generated: '生成',
  composite: '合成',
  retouch: '人工修订',
} as const;
export type ProductionEntry = { shot: number; method: keyof typeof productionMethods; code: string };
export type ProductionReport = {
  kitId: string;
  kitRevision: number;
  revision: number;
  stamp: string;
  canDecide: boolean;
  approved: boolean;
  stale: boolean;
  pending: number;
  boards: number[];
  sources: { code: string; name: string; kind: string; slot: number; shot?: number }[];
  entries: ProductionEntry[];
};
export const maxProductionEntries = 800;
export function completeSources(report: ProductionReport, entries: ProductionEntry[]) {
  return (
    !!report.boards.length &&
    report.pending === 0 &&
    report.boards.every((shot) => entries.some((e) => e.shot === shot))
  );
}
