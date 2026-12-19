/**
 * /api/stage-models · v13.35 — 3D 模型素材库(导演台用的道具 / 场景 / 角色模型)。
 *
 * GET  ?category=&grade=&q=   自己库里的模型(自带白模在前端,不走接口)
 * POST multipart: file(GLB) + category + name? + grade? + promptEn? + tags? + measureM? + yawOffsetDeg?
 *      检查 → 落盘 → 画缩略图 → 入库。同一个文件再传一次返回原来那件(reused: true),不重复存。
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth-guard';
import { contentHashKey, storagePut } from '@/lib/storage';
import { readBodyCapped } from '@/lib/asset-storage';
import { readGlb } from '@/lib/glb';
import { ModelTooHeavy, renderModelThumb, solidFill, SOLID_MIN_FILL } from '@/lib/stage-model-render';
import { isCategory, isGrade, guessGrade, guessRealSize, measureAxis, rankModels, scaleSize, MODEL_FILE_MAX_MB } from '@/lib/stage-models';
import { checkModelFields, MODELS_PER_USER } from '@/lib/stage-model-input';
import { countStageModels, createStageModel, findStageModelByFile, listStageModels } from '@/lib/repos/stage-model-repo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(request: NextRequest) {
  const g = await requireUser(request);
  if (!g.ok) return NextResponse.json({ message: g.message }, { status: g.status });
  const sp = new URL(request.url).searchParams;
  const category = sp.get('category') || undefined, grade = sp.get('grade') || undefined;
  if (category && !isCategory(category)) return bad('分类只能是 prop / scene / character');
  if (grade && !isGrade(grade)) return bad('精细度只能是 white / rough / fine');
  const all = await listStageModels(g.userId);
  const models = rankModels(all, { category: category as any, grade: grade as any, q: sp.get('q') || undefined });
  return NextResponse.json({ models, total: all.length });
}

export async function POST(request: NextRequest) {
  const g = await requireUser(request);
  if (!g.ok) return NextResponse.json({ message: g.message }, { status: g.status });

  const limit = MODEL_FILE_MAX_MB * 1024 * 1024;
  // 边读边数,超了就停:formData() 会先把整个请求体读进内存,而声明的 Content-Length 可以不带
  const body = await readBodyCapped(new Response(request.body, { headers: request.headers }), limit + 64 * 1024);
  if (!body) return bad(`文件超过 ${MODEL_FILE_MAX_MB}MB`, 413);
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(body), { headers: { 'content-type': request.headers.get('content-type') || '' } }).formData();
  } catch { return bad('请用表单上传(multipart/form-data)'); }
  const file = form.get('file');
  if (!(file instanceof Blob) || !file.size) return bad('缺少模型文件');
  if (file.size > limit) return bad(`文件超过 ${MODEL_FILE_MAX_MB}MB`, 413);

  const fileName = 'name' in file && typeof file.name === 'string' ? file.name.replace(/\.[^.]*$/, '').trim() : '';
  const fields = checkModelFields({
    category: form.get('category') ?? 'prop', name: form.get('name') || fileName || '未命名模型',
    grade: form.get('grade') || undefined, promptEn: form.get('promptEn') || undefined, tags: form.get('tags') || undefined,
    measureM: form.get('measureM') || undefined, yawOffsetDeg: form.get('yawOffsetDeg') || undefined,
  });
  if (!fields.ok) return bad(fields.error);
  const v = fields.value;

  const buf = Buffer.from(await file.arrayBuffer());
  const key = contentHashKey(buf);
  const existing = await findStageModelByFile(g.userId, key);
  if (existing) return NextResponse.json({ model: existing, reused: true });
  if (await countStageModels(g.userId) >= MODELS_PER_USER) return bad(`素材库已有 ${MODELS_PER_USER} 件模型,先删掉不用的`, 409);

  const parsed = readGlb(buf);
  if (!parsed.ok) return bad(parsed.error);
  const { mesh } = parsed;
  const category = v.category!;
  let size = guessRealSize({ w: mesh.max[0] - mesh.min[0], h: mesh.max[1] - mesh.min[1], d: mesh.max[2] - mesh.min[2] }, category);
  if (v.measureM) size = scaleSize(size, v.measureM / size[measureAxis(size)]);
  const yawOffsetDeg = v.yawOffsetDeg ?? 0;

  let thumbPng: Buffer;
  try { thumbPng = renderModelThumb(mesh, category, 320, yawOffsetDeg); } catch (e) {
    if (e instanceof ModelTooHeavy) return bad(e.message);
    throw e;
  }
  const put = await storagePut(buf, 'model/gltf-binary', '.glb');
  const thumb = await storagePut(thumbPng, 'image/png', '.png');
  const { model, reused } = await createStageModel({
    userId: g.userId, category, grade: v.grade ?? guessGrade(mesh), name: v.name!, promptEn: v.promptEn ?? '', tags: v.tags ?? [],
    fileKey: put.key, thumbnail: thumb.url, sizeBytes: buf.length, triangles: mesh.triangles, textures: mesh.textures,
    size, yawOffsetDeg, solid: solidFill(mesh) >= SOLID_MIN_FILL,
  });
  return NextResponse.json({ model, reused }, { status: reused ? 200 : 201 });
}
