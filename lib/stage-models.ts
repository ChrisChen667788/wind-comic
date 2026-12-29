/**
 * lib/stage-models — 3D 模型素材库的口径(v13.35)。纯函数,前后端共用。
 *
 * 为什么有这个库:3D 模型要么自己搭、要么花钱生成,同一张桌子没必要做两遍。
 * 做过的模型按「场景 / 角色 / 道具」和「白模 / 粗模 / 精模」入库,下次先在库里找,找到就直接摆。
 * 找的口径只有一份(`rankModels` / `suggestForShot`):界面的搜索、这一镜的推荐、以后「生成前先查库」都走它。
 */
import catalog from './stage-model-catalog.json';
import { propFootprint, type StageModelRef, type StageProp } from './stage-props';

export const MODEL_CATEGORIES = { prop: '道具', scene: '场景', character: '角色' } as const;
export type ModelCategory = keyof typeof MODEL_CATEGORIES;
export const MODEL_GRADES = { white: '白模', rough: '粗模', fine: '精模' } as const;
export type ModelGrade = keyof typeof MODEL_GRADES;
export const GRADE_HINT: Record<ModelGrade, string> = {
  white: '没有贴图的体块,用来定构图和站位',
  rough: '有大致造型,细节不多',
  fine: '造型和贴图都做完了',
};

export const MODEL_FILE_MAX_MB = 40;
export const MODEL_NAME_MAX = 40;
export const MODEL_TAGS_MAX = 12;

/** 库里的一件模型(接口返回的形状);自带白模也用同一形状,`builtin: true` */
export interface StageModel {
  id: string;
  builtin?: boolean;
  category: ModelCategory;
  grade: ModelGrade;
  modelGroup?: string;
  name: string;
  /** 进提示词的英文名;空 = 不进 */
  promptEn: string;
  tags: string[];
  url: string;
  thumbnail: string;
  size: { w: number; h: number; d: number };
  triangles: number;
  textures: number;
  sizeBytes?: number;
  yawOffsetDeg: number;
  solid: boolean;
  /** 已经用在几个镜头里 */
  usedCount: number;
  /** 摆上台时的缺省离地高度(窗户) */
  yM?: number;
  createdAt?: string;
}

const isKey = <T extends object>(o: T, v: unknown): v is keyof T & string => typeof v === 'string' && Object.prototype.hasOwnProperty.call(o, v);
export const isCategory = (v: unknown): v is ModelCategory => isKey(MODEL_CATEGORIES, v);
export const isGrade = (v: unknown): v is ModelGrade => isKey(MODEL_GRADES, v);

/** 自带的白模:随仓库发布,不用生成、不用上传(scripts/stage-models) */
export const BUILTIN_MODELS: StageModel[] = (catalog as Array<{
  key: string; name: string; en: string; category: string; match: string[]; yM?: number;
  size: { w: number; h: number; d: number }; triangles: number; solid: boolean;
}>).map((m) => ({
  id: `builtin:${m.key}`, builtin: true, category: m.category as ModelCategory, grade: 'white', name: m.name, promptEn: m.en, tags: m.match,
  url: `/stage-models/${m.key}.glb`, thumbnail: `/stage-models/${m.key}.png`, size: m.size, triangles: m.triangles, textures: 0,
  yawOffsetDeg: 0, solid: m.solid, usedCount: 0, ...(m.yM ? { yM: m.yM } : {}),
}));

/** 舞台数据里存的那份快照 */
export function toModelRef(m: StageModel): StageModelRef {
  return {
    modelId: m.id, url: m.url, name: m.name, size: m.size,
    ...(m.yawOffsetDeg ? { yawOffsetDeg: m.yawOffsetDeg } : {}), ...(m.grade === 'white' ? { white: true } : {}), ...(m.solid ? { solid: true } : {}),
  };
}

/** 新道具摆在机位前方多远(米) */
const DROP_Z = 6, GAP_M = 0.3, EDGE_X = 6;

/**
 * 摆上台:场景正面敞开、朝机位,往前推到机位刚好站在入口里侧;
 * 道具放在机位前方 6 米、正面朝机位,与同一排已有的左右错开,不叠在一起。
 */
export function placeModel(m: StageModel, existing: StageProp[]): StageProp {
  const used = new Set(existing.map((p) => p.id));
  let i = 0;
  while (used.has(`m${i}`)) i++;
  const scene = m.category === 'scene';
  let x = 0;
  if (!scene) {
    const row = existing.filter((p) => p.category === 'prop' && Math.abs(p.z - DROP_Z) < 1.5)
      .map((p) => { const xs = propFootprint(p).map(([fx]) => fx); return [Math.min(...xs), Math.max(...xs)]; });
    if (row.some(([l, r]) => l < m.size.w / 2 && r > -m.size.w / 2)) {
      const left = Math.min(...row.map(([l]) => l)) - GAP_M - m.size.w / 2, right = Math.max(...row.map(([, r]) => r)) + GAP_M + m.size.w / 2;
      x = Math.abs(left) <= Math.abs(right) ? left : right;
    }
    x = Math.max(-EDGE_X, Math.min(EDGE_X, x));
  }
  return {
    ...toModelRef(m), id: `m${i}`, category: scene ? 'scene' : 'prop',
    ...(m.promptEn && !scene ? { en: m.promptEn } : {}),
    x: Number(x.toFixed(2)), z: scene ? Number((m.size.d / 2 - 1).toFixed(2)) : DROP_Z,
    yawDeg: 180, ...(m.yM ? { yM: m.yM } : {}),
  };
}

/**
 * 由模型原始坐标猜实际尺寸(米)。glTF 规定单位是米,但很多工具导出的是厘米,
 * 生成式模型则一律归一到 1 左右 —— 最长边落在常识范围内就照用,像厘米就除以 100,其余按分类给个常见尺寸。
 * 只是初值,用户可改。
 */
export function guessRealSize(raw: { w: number; h: number; d: number }, category: ModelCategory): { w: number; h: number; d: number } {
  const longest = Math.max(raw.w, raw.h, raw.d);
  const [lo, hi, fallback] = category === 'character' ? [1.2, 2.5, 1.7] : category === 'scene' ? [3, 120, 8] : [0.05, 15, 1];
  const ok = (v: number) => v >= lo && v <= hi;
  const k = ok(longest) ? 1 : ok(longest / 100) ? 0.01 : fallback / longest;
  return scaleSize(raw, k);
}

const r4 = (n: number) => Number(n.toFixed(4));
export const scaleSize = (s: { w: number; h: number; d: number }, k: number) => ({ w: r4(s.w * k), h: r4(s.h * k), d: r4(s.d * k) });

/** 用户填的是哪条边:有高度就按高度;地毯这类扁平的按宽度 */
export const measureAxis = (s: { w: number; h: number; d: number }): 'h' | 'w' | 'd' =>
  s.h >= Math.max(s.w, s.d) * 0.02 ? 'h' : s.w >= s.d ? 'w' : 'd';
export const AXIS_CN = { h: '高', w: '宽', d: '深' } as const;

/** 没有贴图、面数又少的先当白模;其余先当粗模 —— 精模由用户自己标,机器看不出做没做完 */
export const guessGrade = (s: { triangles: number; textures: number }): ModelGrade => (s.textures === 0 && s.triangles <= 20_000 ? 'white' : 'rough');

/** 标签:去空白、去重、截断 */
export function cleanTags(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,，、;；\n]/) : [];
  return [...new Set(list.filter((t): t is string => typeof t === 'string').map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => t && t.length <= 20))].slice(0, MODEL_TAGS_MAX);
}

const norm = (s: string) => s.toLowerCase().replace(/[\s,.,。、:::;;!!??\-—_()()[\]【】<>《》「」『』"'“”‘’]/g, '');
const grams = (s: string) => { const out = new Set<string>(); for (let i = 0; i + 1 < s.length; i++) out.add(s.slice(i, i + 2)); return out; };

/** 搜索词与一件模型的匹配度 0–1:名字 / 标签 / 英文名,取最像的那个 */
export function modelMatchScore(query: string, m: Pick<StageModel, 'name' | 'tags' | 'promptEn'>): number {
  const q = norm(query);
  if (!q) return 0;
  let best = 0;
  for (const [i, raw] of [m.name, ...m.tags, m.promptEn].entries()) {
    const t = norm(raw);
    if (!t) continue;
    const top = i === 0 ? 1 : 0.95;
    let s = 0;
    if (t === q) s = top;
    else if (t.includes(q) || q.includes(t)) s = 0.6 + 0.3 * (Math.min(t.length, q.length) / Math.max(t.length, q.length));
    else {
      const a = grams(q), b = grams(t);
      let hit = 0;
      for (const g of a) if (b.has(g)) hit++;
      if (a.size + b.size) s = (0.6 * 2 * hit) / (a.size + b.size);
    }
    best = Math.max(best, s);
  }
  return Number(best.toFixed(3));
}

export interface ModelFilter { category?: ModelCategory; grade?: ModelGrade; q?: string; tags?: string[] }
const MIN_SCORE = 0.25;

/** 筛选 + 排序:有搜索词按匹配度,没有就自己的在前、用得多的在前 */
export function rankModels(models: StageModel[], f: ModelFilter): StageModel[] {
  const tags = (f.tags || []).map(t => t.trim().toLowerCase());
  const pool = models.filter(m => (!f.category || m.category === f.category) && (!f.grade || m.grade === f.grade)
    && tags.every(t => m.tags.some(raw => raw.trim().toLowerCase() === t)));
  const q = (f.q || '').trim();
  const byUse = (a: StageModel, b: StageModel) => Number(!!a.builtin) - Number(!!b.builtin) || b.usedCount - a.usedCount;
  if (!q) return pool.slice().sort(byUse);
  return pool
    .map((m) => ({ m, s: modelMatchScore(q, m) }))
    .filter((x) => x.s >= MIN_SCORE)
    .sort((a, b) => b.s - a.s || byUse(a.m, b.m))
    .map((x) => x.m);
}

/**
 * 这一镜用得上哪些:镜头描述里出现了模型的名字或标签(至少两个字,单字「门」「床」误伤太多)。
 * 同一个东西优先给用户自己的,再给精细度高的、命中词更长的。
 */
export function suggestForShot(text: string | undefined, models: StageModel[], limit = 6): StageModel[] {
  const t = norm(text || '');
  if (!t) return [];
  const gradeRank: Record<ModelGrade, number> = { white: 0, rough: 1, fine: 2 };
  return models
    .map((m) => ({ m, len: Math.max(0, ...[m.name, ...m.tags].map(norm).filter((w) => w.length >= 2 && t.includes(w)).map((w) => w.length)) }))
    .filter((x) => x.len > 0)
    .sort((a, b) => Number(!!a.m.builtin) - Number(!!b.m.builtin) || b.len - a.len || gradeRank[b.m.grade] - gradeRank[a.m.grade])
    .slice(0, limit)
    .map((x) => x.m);
}
