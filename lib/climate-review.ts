// Compare observed details only. An unmarked item is not evidence of a match.
export const climateFields = [
  ['season', '季节', ['春', '夏', '秋', '冬', '旱季', '雨季']],
  ['light', '光照', ['晨光', '白昼', '黄昏', '夜景', '室内']],
  ['weather', '天气', ['晴', '阴', '雨', '雪', '雾', '室内']],
  ['foliage', '植被', ['新叶', '浓绿', '秋色', '落叶', '积雪', '无植被']],
  ['wardrobe', '服饰', ['短袖', '长袖', '外套', '冬装', '无人物']],
] as const;
export type Observation = Record<(typeof climateFields)[number][0], string>;
export const emptyObservation = (): Observation => ({
  season: '',
  light: '',
  weather: '',
  foliage: '',
  wardrobe: '',
});
export const decisions = { pending: '待复核', intent: '艺术意图', fix: '需要调整', matched: '确认衔接' };
export type CutObservation = { ref: string; shot: number; unavailable?: boolean; values: Observation };
export type ClimateReview = {
  left: CutObservation;
  right: CutObservation;
  decision: keyof typeof decisions;
  remark: string;
  revision: number;
};
export type ClimateSummary = {
  boards: CutObservation[];
  history: ClimateReview[];
  revision: number;
  editable: boolean;
};
export function climateChanges(a: Observation, b: Observation) {
  const missing: string[] = [],
    changed: string[] = [];
  for (const [key, label] of climateFields) {
    if (!a[key] || !b[key]) missing.push(label);
    else if (a[key] !== b[key]) changed.push(label + '从' + a[key] + '切换至' + b[key]);
  }
  return { missing, changed };
}
export function currentCut(row: ClimateReview, left: CutObservation, right: CutObservation) {
  return (
    row.left.ref === left.ref &&
    row.right.ref === right.ref &&
    climateFields.every(
      ([key]) => left.values[key] === row.left.values[key] && right.values[key] === row.right.values[key],
    )
  );
}
export function parseObservation(raw: unknown) {
  if (!raw || typeof raw !== 'object') return null;
  const clean = emptyObservation();
  for (const [key, , options] of climateFields) {
    const value = (raw as Observation)[key];
    if (value !== '' && !(options as readonly string[]).includes(value)) return null;
    clean[key] = value;
  }
  return clean;
}
