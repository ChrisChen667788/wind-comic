/**
 * lib/stage-model-generate — 用 Tripo 生成模型的口径(v13.36)。纯函数,前后端共用:价格只有这一份,按钮上写的和服务端记账的是同一个数。
 *
 * 次序固定:**先在库里找,找到就不生成**。3D 生成按次收费,同一张桌子没必要付两次钱。
 */
import { BUILTIN_MODELS, cleanTags, modelMatchScore, suggestForShot, type ModelCategory, type ModelGrade, type StageModel } from './stage-models';

/** 官方价目(2026-12-19 核,developers.tripo3d.ai/en/pricing,H3.1):不带贴图 / 标准贴图 / 高清贴图;失败和取消不收 */
const CREDITS: Record<'text' | 'image', Record<ModelGrade, number>> = {
  text: { white: 10, rough: 20, fine: 30 },
  image: { white: 20, rough: 30, fine: 40 },
};
export const generationCredits = (grade: ModelGrade, fromImage: boolean): number => CREDITS[fromImage ? 'image' : 'text'][grade];

/** 人民币折算仅作预算参考。可用 TRIPO_CNY_PER_CREDIT 改 */
export const DEFAULT_CNY_PER_CREDIT = 0.07;
export const creditsToCny = (credits: number, perCredit = DEFAULT_CNY_PER_CREDIT): number => Math.round(credits * perCredit * 100) / 100;

/** HD 3.1 Studio 参考上限。提交前仍由本机路由按实际参数核价。 */
export const studioEstimate = (grade: ModelGrade, fromImage: boolean) =>
  (fromImage ? 15 : 20) + ({ white: 0, rough: 10, fine: 25 })[grade];

export const DESKTOP_MODES = ['auto', 'studio', 'fallback', 'api', 'expiring', 'quality'] as const;
export type DesktopMode = typeof DESKTOP_MODES[number];
export const isDesktopMode = (v: unknown): v is DesktopMode => DESKTOP_MODES.some(m => m === v);
export const isDualMode = (v?: string) => v === 'auto' || v === 'expiring' || v === 'quality';
export type DesktopLimits = { per_job: number; per_day: number; per_project: number };
export type DesktopInfo = {
  api: boolean; studio: boolean; apiLimits?: DesktopLimits; studioLimits?: DesktopLimits;
};

export const GENERATE_PROMPT_MAX = 500;
export const GENERATE_IMAGE_MAX_MB = 20;

const GRADE_RANK: Record<ModelGrade, number> = { white: 0, rough: 1, fine: 2 };
const SIMILAR_MIN = 0.45;

/**
 * 生成之前:库里有没有能直接用的(自己的 + 自带白模,只看同一分类)。
 * 描述里提到了它的名字 / 标签,或描述和它的名字很像,都算。够精细的排前面 —— 精细度不够的也给看,
 * 由用户决定值不值得再花钱。
 */
export function findReusable(prompt: string, category: ModelCategory, grade: ModelGrade, models: StageModel[], limit = 6): StageModel[] {
  const pool = models.filter((m) => m.category === category);
  const named = new Set(suggestForShot(prompt, pool, pool.length).map((m) => m.id));
  return pool
    .map((m) => ({ m, s: Math.max(named.has(m.id) ? 0.6 : 0, modelMatchScore(prompt, m)) }))
    .filter((x) => x.s >= SIMILAR_MIN)
    .sort((a, b) => Number(GRADE_RANK[b.m.grade] >= GRADE_RANK[grade]) - Number(GRADE_RANK[a.m.grade] >= GRADE_RANK[grade]) || Number(!!a.m.builtin) - Number(!!b.m.builtin) || b.s - a.s)
    .slice(0, limit)
    .map((x) => x.m);
}

/** 生成的模型拿描述当名字,往往很长,以后按镜头描述找不着它 —— 把描述里出现的常见物件词抽出来当标签(用户可改) */
export function tagsFromPrompt(prompt: string): string[] {
  const words = BUILTIN_MODELS.flatMap((m) => [m.name, ...m.tags]).filter((w) => w.length >= 2 && prompt.includes(w));
  return cleanTags(words.sort((a, b) => b.length - a.length));
}

export type GenerateStatus = 'submitting' | 'running' | 'saving' | 'done' | 'failed';

/** 一次生成(接口返回的形状) */
export interface GenerateJob {
  id: string;
  status: GenerateStatus;
  /** 0–100;还没有进度时为 0 */
  progress: number;
  prompt: string;
  category: ModelCategory;
  grade: ModelGrade;
  /** 预计 / 实际扣的积分 */
  credits: number;
  channel?: 'api' | 'studio' | 'pending';
  estimated?: boolean;
  error?: string;
  /** 生成成功但入不了库时,原文件在这里,钱不白花 */
  fileUrl?: string;
  model?: StageModel;
  createdAt: string;
  updatedAt?: string;
}

export interface GeneratorInfo { desktop?: DesktopInfo; nativeApi?: boolean; available: boolean; mock: boolean; cnyPerCredit: number; jobs: GenerateJob[] }
