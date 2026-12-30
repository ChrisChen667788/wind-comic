import { zipSync, strToU8 } from 'fflate';
import { createHash } from 'node:crypto';
import { requireUser } from '@/lib/auth-guard';
import { getStageModel } from '@/lib/repos/stage-model-repo';
import { readModelFile } from '@/lib/stage-model-files';
import { contentHashKey } from '@/lib/storage';
import { readGlb } from '@/lib/glb';
import { fitToSize } from '@/lib/stage-props';
import { MODEL_FILE_MAX_MB } from '@/lib/stage-models';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = requireUser(req);
  if (!g.ok) return fail(g.message, g.status);
  const { id } = await params;
  const model = await getStageModel(id, g.userId);
  if (!model) return fail('找不到模型。', 404);
  try {
    const source = await readModelFile(model.url);
    if (
      !source ||
      source.length > MODEL_FILE_MAX_MB * 1024 * 1024 ||
      model.url !== '/api/serve-file?key=' + contentHashKey(source)
    )
      return fail('原件缺失或内容已变化，请检查模型文件。', 409);
    const parsed = readGlb(source);
    if (!parsed.ok) return fail('原件不能安全解析，请核对模型。', 409);
    const { min, max, triangles } = parsed.mesh;
    const { origin, scale } = fitToSize(min, max, model.size);
    const manifest = {
      version: 1,
      source: 'model.glb',
      sha256: createHash('sha256').update(source).digest('hex'),
      axes: 'GLB X width, Y up, Z depth',
      origin: 'bottom center',
      anchorInFile: origin,
      metersPerUnit: scale,
      sizeMeters: model.size,
      yawOffsetDeg: model.yawOffsetDeg,
      triangles,
    };
    const note = [
      '# Blender 修订包',
      '使用副本操作。model.glb 为原始文件，可能含作者信息，请勿直接公开整个修订包。',
      '在 Blender 导入 model.glb。默认导入器负责 GLB 的 Y 向上与 Blender 的 Z 向上之间的转换。不要重复旋转坐标轴。',
      'GLB 底面中心坐标为 ' +
        origin.join('，') +
        '。每个文件单位对应 ' +
        scale +
        ' 米。若需米制网格，请在副本上按这个比例等比缩放并应用缩放。',
      '将精修结果另存为自包含 GLB。在原模型的编辑区选择「导入修订」，核对换算后的尺寸、面数与朝向。确认后在导演台切换档位，切回原档即可还原。',
      'revision.json 记录原件摘要、模型尺寸和锚点。它不包含项目镜头或人物站位。',
    ].join('\n\n');
    const bytes = zipSync(
      {
        'model.glb': source,
        'revision.json': strToU8(JSON.stringify(manifest, null, 2)),
        'README.md': strToU8(note),
      },
      { level: 0 },
    );
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...headers,
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="blender-revision.zip"',
      },
    });
  } catch {
    return fail('导出失败，请核对原件后重试。', 503);
  }
}
