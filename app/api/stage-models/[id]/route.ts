/**
 * /api/stage-models/[id] · v13.35
 *
 * PATCH  改名字 / 分类 / 精细度 / 英文名 / 标签 / 实际尺寸 / 正面朝向(改朝向会重画缩略图)
 * DELETE 从库里移除。已经摆进镜头的不受影响:舞台里存的是模型地址的快照,文件有引用就不会被清理。
 *
 * 只能动自己的;别人的一律当不存在(404),不透露它存在。
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth-guard';
import { checkModelFields } from '@/lib/stage-model-input';
import { resizeModel } from '@/lib/model-units';
import { modelShotReferences, deleteStageModel, getStageModel, updateStageModel, type StageModelPatch } from '@/lib/repos/stage-model-repo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const notFound = () => NextResponse.json({ error: '素材库里没有这件模型' }, { status: 404 });

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireUser(request);
  if (!g.ok) return NextResponse.json({ message: g.message }, { status: g.status });
  const { id } = await params;
  const before = await getStageModel(id, g.userId);
  if (!before) return notFound();
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: '请求体不是合法 JSON' }, { status: 400 });
  const fields = checkModelFields(body);
  if (!fields.ok) return NextResponse.json({ error: fields.error }, { status: 400 });
  const { measureM, ...rest } = fields.value;
  const patch: StageModelPatch = rest;
  if (measureM !== undefined) {
    const size = resizeModel(before.size, measureM);
    if (!size) return NextResponse.json({ error: '校准后尺寸无效或有边超过 300 米，请调小实际尺寸。' }, { status: 400 });
    patch.size = size;
  }

  const category = rest.category ?? before.category, yaw = rest.yawOffsetDeg ?? before.yawOffsetDeg;
  if (category !== before.category || yaw !== before.yawOffsetDeg) {
    // 缩略图按分类取角度、按正面朝向摆;重画失败不拦修改
    try {
      const [{ loadStageMesh }, { renderModelThumb }, { storagePut }] = await Promise.all([
        import('@/lib/stage-model-files'), import('@/lib/stage-model-render'), import('@/lib/storage'),
      ]);
      const mesh = await loadStageMesh(before.url);
      if (mesh) patch.thumbnail = (await storagePut(renderModelThumb(mesh, category, 320, yaw), 'image/png', '.png')).url;
    } catch (e) {
      console.warn('[stage-models] 重画缩略图失败,沿用旧的:', e);
    }
  }
  const model = await updateStageModel(id, g.userId, patch);
  return model ? NextResponse.json({ model }) : notFound();
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireUser(request);
  if (!g.ok) return NextResponse.json({ message: g.message }, { status: g.status });
  const { id } = await params;
  return (await deleteStageModel(id, g.userId)) ? NextResponse.json({ ok: true }) : notFound();
}

// 移除前重新核对引用，不使用打开素材库时的旧计数。
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requireUser(request);
  if (!g.ok) return NextResponse.json({ message: g.message }, { status: g.status });
  const refs = await modelShotReferences((await params).id, g.userId);
  if (!refs) return notFound();
  return NextResponse.json({ references: refs }, { headers: { 'Cache-Control': 'private, no-store' } });
}
