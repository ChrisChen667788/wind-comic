/**
 * lib/stage-model-input — 素材库接口收到的字段怎么校验(v13.35)。上传与修改共用一份。
 */
import { isModelUnit, type ModelUnit } from './model-units';
import { isPromptEn, STAGE_PROP_EN_MAX } from './stage-props';
import { cleanTags, isCategory, isGrade, MODEL_NAME_MAX, type ModelCategory, type ModelGrade } from './stage-models';

/** 每个用户最多多少件:列表、搜索、推荐都在内存里算,也免得一个账号把磁盘写满 */
export const MODELS_PER_USER = 500;

export interface ModelFields {
  modelGroup?: string;
  fileUnit?: ModelUnit;
  category?: ModelCategory; grade?: ModelGrade; name?: string; promptEn?: string; tags?: string[];
  /** 实际尺寸:主要那条边(高,扁平的是宽)有多少米 */
  measureM?: number;
  yawOffsetDeg?: number;
}

/** 只认识的字段才看;没给的不动。表单来的数字是字符串,一并接受 */
export function checkModelFields(raw: Record<string, unknown>): { ok: true; value: ModelFields } | { ok: false; error: string } {
  const out: ModelFields = {};
  const bad = (error: string) => ({ ok: false as const, error });
  if (raw.category !== undefined) {
    if (!isCategory(raw.category)) return bad('分类只能是 prop(道具)/ scene(场景)/ character(角色)');
    out.category = raw.category;
  }
  if (raw.grade !== undefined) {
    if (!isGrade(raw.grade)) return bad('精细度只能是 white(白模)/ rough(粗模)/ fine(精模)');
    out.grade = raw.grade;
  }
  if (raw.fileUnit !== undefined) {
    if (!isModelUnit(raw.fileUnit)) return bad('文件单位仅支持自动估算、米、厘米或毫米');
    out.fileUnit = raw.fileUnit;
  }
  if (raw.modelGroup !== undefined) {
    if (typeof raw.modelGroup !== 'string' || raw.modelGroup.trim().length > 40 || /[\u0000-\u001f\u007f]/.test(raw.modelGroup))
      return bad('模型组名最多 40 个字符，不能换行');
    out.modelGroup = raw.modelGroup.trim();
  }
  if (raw.name !== undefined) {
    const name = typeof raw.name === 'string' ? raw.name.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
    if (!name) return bad('名字不能为空');
    out.name = name.slice(0, MODEL_NAME_MAX);
  }
  if (raw.promptEn !== undefined) {
    const en = typeof raw.promptEn === 'string' ? raw.promptEn.replace(/\s+/g, ' ').trim() : '';
    if (en.length > STAGE_PROP_EN_MAX) return bad(`英文名不能超过 ${STAGE_PROP_EN_MAX} 个字符`);
    if (en && !isPromptEn(en)) return bad('英文名只能用英文 —— 它会进提示词,中文会被视频模型当成画面文字画出来');
    out.promptEn = en;
  }
  if (raw.tags !== undefined) out.tags = cleanTags(raw.tags);
  if (raw.measureM !== undefined) {
    const m = Number(raw.measureM);
    if (!(m >= 0.01 && m <= 300)) return bad('实际尺寸要在 0.01–300 米之间');
    out.measureM = m;
  }
  if (raw.yawOffsetDeg !== undefined) {
    const d = Number(raw.yawOffsetDeg);
    if (![0, 90, 180, 270].includes(d)) return bad('正面修正只能是 0 / 90 / 180 / 270 度');
    out.yawOffsetDeg = d;
  }
  return { ok: true, value: out };
}
