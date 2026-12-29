/**
 * lib/stage-model-ingest — 一个 GLB 怎么变成素材库里的一件(v13.36 从上传接口抽出)。服务端用。
 * 上传和 Tripo 生成走同一条:查重 → 读取 → 量尺寸 → 画缩略图 → 落盘 → 入库。
 */
import { contentHashKey, storagePut } from './storage';
import { readGlb } from './glb';
import { ModelTooHeavy, renderModelThumb, solidFill, SOLID_MIN_FILL } from './stage-model-render';
import { guessGrade, guessRealSize, measureAxis, scaleSize, type ModelCategory, type StageModel } from './stage-models';
import { MODELS_PER_USER, type ModelFields } from './stage-model-input';
import { countStageModels, createStageModel, findStageModelByFile } from './repos/stage-model-repo';

export type IngestResult = { ok: true; model: StageModel; reused: boolean } | { ok: false; error: string; status: 400 | 409 };

export async function ingestStageModel(userId: string, buf: Buffer, f: ModelFields & { category: ModelCategory; name: string }): Promise<IngestResult> {
  const key = contentHashKey(buf);
  const existing = await findStageModelByFile(userId, key);
  if (existing) return { ok: true, model: existing, reused: true };
  if (await countStageModels(userId) >= MODELS_PER_USER) return { ok: false, status: 409, error: `素材库已有 ${MODELS_PER_USER} 件模型,先删掉不用的` };

  const parsed = readGlb(buf);
  if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
  const { mesh } = parsed;
  let size = guessRealSize({ w: mesh.max[0] - mesh.min[0], h: mesh.max[1] - mesh.min[1], d: mesh.max[2] - mesh.min[2] }, f.category);
  if (f.measureM) size = scaleSize(size, f.measureM / size[measureAxis(size)]);
  const yawOffsetDeg = f.yawOffsetDeg ?? 0;

  let thumbPng: Buffer;
  try { thumbPng = renderModelThumb(mesh, f.category, 320, yawOffsetDeg); } catch (e) {
    if (e instanceof ModelTooHeavy) return { ok: false, status: 400, error: e.message };
    throw e;
  }
  const put = await storagePut(buf, 'model/gltf-binary', '.glb');
  const thumb = await storagePut(thumbPng, 'image/png', '.png');
  const { model, reused } = await createStageModel({
    userId, modelGroup: f.modelGroup, category: f.category, grade: f.grade ?? guessGrade(mesh), name: f.name, promptEn: f.promptEn ?? '', tags: f.tags ?? [],
    fileKey: put.key, thumbnail: thumb.url, sizeBytes: buf.length, triangles: mesh.triangles, textures: mesh.textures,
    size, yawOffsetDeg, solid: solidFill(mesh) >= SOLID_MIN_FILL,
  });
  return { ok: true, model, reused };
}
