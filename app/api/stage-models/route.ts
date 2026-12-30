/**
 * /api/stage-models · v13.35 — 3D 模型素材库(导演台用的道具 / 场景 / 角色模型)。
 *
 * GET  ?category=&grade=&q=   自己库里的模型(自带白模在前端,不走接口)
 * POST multipart: file(GLB) + category + name? + grade? + promptEn? + tags? + measureM? + yawOffsetDeg?
 *      检查 → 落盘 → 画缩略图 → 入库。同一个文件再传一次返回原来那件(reused: true),不重复存。
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth-guard';
import { readBodyCapped } from '@/lib/asset-storage';
import { isCategory, isGrade, rankModels, MODEL_FILE_MAX_MB, MODEL_TAGS_MAX } from '@/lib/stage-models';
import { checkModelFields } from '@/lib/stage-model-input';
import { ingestStageModel } from '@/lib/stage-model-ingest';
import { revisionGroup, revisionState } from '@/lib/model-revision';
import { getStageModel, listStageModels } from '@/lib/repos/stage-model-repo';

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
  const tags = sp.getAll('tag').map(t => t.trim());
  if (tags.length > MODEL_TAGS_MAX || tags.some(t => !t || t.length > 20)) return bad('标签数量或长度不正确');
  const all = await listStageModels(g.userId);
  const models = rankModels(all, { category: category as any, grade: grade as any, q: sp.get('q') || undefined, tags });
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
    fileUnit: form.get('fileUnit') ?? undefined,
    modelGroup: form.get('modelGroup') ?? undefined,
    grade: form.get('grade') || undefined, promptEn: form.get('promptEn') || undefined, tags: form.get('tags') || undefined,
    measureM: form.get('measureM') || undefined, yawOffsetDeg: form.get('yawOffsetDeg') || undefined,
  });
  if (!fields.ok) return bad(fields.error);

  const revisionOf = form.get('revisionOf');
  if (revisionOf !== null) {
    if (typeof revisionOf !== 'string' || !revisionOf || revisionOf.length > 80) return bad('请重新选择原模型');
    const base = await getStageModel(revisionOf, g.userId);
    if (!base) return bad('找不到原模型', 404);
    if (revisionState(base) !== form.get('revisionState')) return bad('原模型设置已变化，请刷新后再比较', 409);
    fields.value.category = base.category;
    fields.value.modelGroup = revisionGroup(base);
    fields.value.name = base.name.slice(0, 35) + ' · 修订';
    fields.value.promptEn = base.promptEn;
    fields.value.tags = base.tags;
    fields.value.grade = base.grade;
    fields.value.yawOffsetDeg ??= base.yawOffsetDeg;
  }
  const r = await ingestStageModel(g.userId, Buffer.from(await file.arrayBuffer()), { ...fields.value, category: fields.value.category!, name: fields.value.name! });
  if (!r.ok) return bad(r.error, r.status);
  return NextResponse.json({ model: r.model, reused: r.reused }, { status: r.reused ? 200 : 201 });
}
