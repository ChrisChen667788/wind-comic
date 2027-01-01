import type { VideoGenerateResult } from './video-providers/types';

export type VideoCostEvidence =
  | { source: 'unknown'; cny: null }
  | { source: 'receipt'; cny: number }
  | { source: 'estimate'; cny: number; basis: 'tokens' | 'provider' };
const unknownCost: VideoCostEvidence = { source: 'unknown', cny: null };
function amount(v: unknown): v is number {
  return (
    typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1_000_000 && (v === 0 || v >= 0.000001)
  );
}

// The provider must explicitly report the final amount for this task. Tokens, time
// or a generic fallback budget never prove what the provider actually charged.
export function videoCostEvidence(result?: VideoGenerateResult): VideoCostEvidence {
  if (!result) return unknownCost;
  const bill = result.billingReceipt;
  if (bill) {
    if (
      bill.currency !== 'CNY' ||
      bill.final !== true ||
      !amount(bill.amount) ||
      typeof result.upstreamId !== 'string' ||
      !result.upstreamId.trim() ||
      bill.taskId !== result.upstreamId
    )
      return unknownCost;
    return { source: 'receipt', cny: bill.amount };
  }
  const priced = result.provider === 'seedance-ark' ? result.arkUsage?.estCostCny : undefined;
  if (amount(priced) && priced > 0) return { source: 'estimate', basis: 'tokens', cny: priced };
  const estimate = result.estCostCny;
  if (amount(estimate) && estimate > 0) return { source: 'estimate', basis: 'provider', cny: estimate };
  return unknownCost;
}

// Only expose these allowlisted fields, including when reading an older database.
export function readVideoCost(raw: unknown): VideoCostEvidence {
  if (typeof raw !== 'string') return unknownCost;
  try {
    const v = JSON.parse(raw);
    if (!amount(v?.cny)) return unknownCost;
    if (v.source === 'receipt') return { source: 'receipt', cny: v.cny };
    if (v.source === 'estimate' && v.cny > 0 && ['tokens', 'provider'].includes(v.basis))
      return { source: 'estimate', basis: v.basis, cny: v.cny };
  } catch {
    /* Missing and damaged entries carry no evidence. */
  }
  return unknownCost;
}

export function videoCostSummary(items: ReadonlyArray<{ cost?: VideoCostEvidence }>) {
  const totals = {
    receipt: { count: 0, cny: null as number | null },
    estimate: { count: 0, cny: null as number | null },
    unknown: 0,
  };
  for (const { cost } of items) {
    if (!cost || cost.source === 'unknown') {
      totals.unknown++;
      continue;
    }
    const group = totals[cost.source];
    group.count++;
    group.cny = Math.round(((group.cny ?? 0) + cost.cny) * 1e6) / 1e6;
  }
  return totals;
}

export const formatVideoAmount = (v: number | null) =>
  v === null ? '—' : '¥' + v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
