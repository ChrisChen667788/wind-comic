import type { StageModel } from './stage-models';
export const revisionGroup = (model: StageModel) => model.modelGroup || '修订-' + model.id;
export const revisionState = (m: StageModel) =>
  JSON.stringify([
    m.id,
    m.name,
    m.grade,
    m.modelGroup ?? '',
    m.category,
    m.yawOffsetDeg,
    m.size.w,
    m.size.h,
    m.size.d,
    m.triangles,
    m.promptEn,
    m.tags,
  ]);
