import { modelMatchScore, type StageModel } from './stage-models';

export type SimilarModel = { id: string; reasons: string[] };
export type Neighbor = SimilarModel & { model: StageModel; same: boolean; score: number };

const canonical = (s: string) => s.normalize('NFKC').trim().toLowerCase();
const dimensions = (m: StageModel) =>
  m.yawOffsetDeg % 180 ? [m.size.d, m.size.h, m.size.w] : [m.size.w, m.size.h, m.size.d];
export function rankNeighbors(
  ref: StageModel,
  items: StageModel[],
  keys: ReadonlyMap<string, string>,
): Neighbor[] {
  const tags = new Set(ref.tags.map(canonical).filter(Boolean));
  const sourceSize = dimensions(ref);
  const ranked: Neighbor[] = [];
  for (const m of items) {
    if (m.id === ref.id || m.category !== ref.category) continue;
    const same = !!keys.get(ref.id) && keys.get(ref.id) === keys.get(m.id);
    const group = !!m.modelGroup && ref.modelGroup === m.modelGroup;
    const common = m.tags.filter((t) => tags.has(canonical(t)));
    const match = Math.max(modelMatchScore(ref.name, m), modelMatchScore(m.name, ref));
    const fit = dimensions(m).map((n, i) => n === sourceSize[i] ? 1 : Math.min(n, sourceSize[i]) / Math.max(n, sourceSize[i]));
    const close = fit.every((r) => r >= 0.8);
    if (!same && !group && !common.length && match < 0.5) continue;
    const reasons = [
      ...(same ? ['文件内容相同'] : []),
      ...(group ? ['同一模型组'] : []),
      ...(common.length ? ['共同标签 · ' + common.slice(0, 3).join('、')] : []),
      ...(match >= 0.5 ? ['名称或标签匹配'] : []),
      close ? '三边尺寸接近' : '尺寸有差异',
    ];
    const score = Number(group) * 8 + Math.min(common.length, 3) * 2 + match + Math.min(...fit);
    ranked.push({ model: m, id: m.id, reasons, same, score });
  }
  return ranked.sort(
    (a, b) =>
      Number(b.same) - Number(a.same) ||
      Number(b.model.grade === 'white') - Number(a.model.grade === 'white') ||
      b.score - a.score ||
      b.model.usedCount - a.model.usedCount ||
      a.id.localeCompare(b.id),
  );
}
