export type BatchOffer = { revision: string; parallel: number; queue: boolean; unitCents: number };
export type BatchSelection = {
  revision: string;
  limitCents: number;
  parallel: number;
  ids: string[];
  recover?: string;
};
export type BatchRow = { id: string; episode_number: number | null; status: string; title: string };

// All series episodes enter the same pipeline from a premise. Before the writer
// runs, use the same per-episode estimate as the account-level budget guard.
export function planSeriesBatch<T extends BatchRow>(
  rows: T[],
  offer: BatchOffer,
  selection: BatchSelection,
  force: boolean,
) {
  if (
    !selection ||
    selection.revision !== offer.revision ||
    !Number.isSafeInteger(selection.limitCents) ||
    selection.limitCents < 0 ||
    selection.limitCents > 100_000_000 ||
    !Number.isSafeInteger(selection.parallel) ||
    selection.parallel < 1 ||
    selection.parallel > offer.parallel ||
    !Array.isArray(selection.ids) ||
    !selection.ids.length ||
    selection.ids.length > rows.length ||
    !Number.isSafeInteger(offer.unitCents) ||
    offer.unitCents < 0
  )
    return null;
  const wanted = new Set(selection.ids);
  const chosen = rows.filter(
    (e) =>
      wanted.has(e.id) && (force ? e.status !== 'active' : e.status === 'draft' || e.status === 'failed'),
  );
  if (chosen.length !== selection.ids.length || wanted.size !== selection.ids.length) return null;
  if (
    'recover' in selection &&
    (force || chosen.length !== 1 || chosen[0].id !== selection.recover || chosen[0].status !== 'failed')
  )
    return null;
  const count =
    offer.unitCents === 0
      ? chosen.length
      : Math.min(chosen.length, Math.floor(selection.limitCents / offer.unitCents));
  return {
    selected: chosen.slice(0, count),
    deferred: chosen.slice(count),
    estimateCents: count * offer.unitCents,
    parallel: selection.parallel,
  };
}

export function centsFromText(value: string) {
  const parts = /^(0|[1-9]\d{0,6})(?:\.(\d{1,2}))?$/.exec(value);
  if (!parts) return -1;
  const cents = Number(parts[1]) * 100 + Number((parts[2] || '').padEnd(2, '0'));
  return cents <= 100_000_000 ? cents : -1;
}
