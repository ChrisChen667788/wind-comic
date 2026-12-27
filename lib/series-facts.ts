export const factKinds = ['人物关系', '年代', '地点'] as const;
export interface SeriesFact {
  kind: (typeof factKinds)[number];
  key: string;
  value: string;
  from: number;
  to: number;
}
export function validFact(x: unknown): x is SeriesFact {
  if (!x || typeof x !== 'object') return false;
  const f = x as SeriesFact;
  return (
    factKinds.includes(f.kind) &&
    typeof f.key === 'string' &&
    !!f.key.trim() &&
    f.key.length <= 60 &&
    typeof f.value === 'string' &&
    !!f.value.trim() &&
    f.value.length <= 500 &&
    Number.isSafeInteger(f.from) &&
    f.from > 0 &&
    Number.isSafeInteger(f.to) &&
    f.from <= f.to &&
    f.to <= 100000
  );
}
export function overlaps(a: SeriesFact, b: SeriesFact) {
  return a.kind === b.kind && a.key.trim() === b.key.trim() && a.from <= b.to && b.from <= a.to;
}
// Apply one inclusive range. Carry both unaffected sides forward, even when splitting one long record.
export function reviseFacts(facts: SeriesFact[], patch: SeriesFact, remove = false) {
  if (!validFact(patch)) throw new RangeError('资料卡内容或区间无效。');
  const out: SeriesFact[] = [];
  for (const f of facts) {
    if (!overlaps(f, patch)) {
      out.push(f);
      continue;
    }
    if (f.from < patch.from) out.push({ ...f, to: patch.from - 1 });
    if (f.to > patch.to) out.push({ ...f, from: patch.to + 1 });
  }
  if (!remove)
    out.push({
      kind: patch.kind,
      key: patch.key.trim(),
      value: patch.value.trim(),
      from: patch.from,
      to: patch.to,
    });
  if (out.length > 400) throw new RangeError('每个系列最多保存 400 段资料。');
  return out.sort((a, b) => a.from - b.from || a.to - b.to);
}
