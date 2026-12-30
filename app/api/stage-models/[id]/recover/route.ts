import { requireUser } from '@/lib/auth-guard';
import { readBodyCapped } from '@/lib/asset-storage';
import { getStageModel } from '@/lib/repos/stage-model-repo';
import { revisionState } from '@/lib/model-revision';
import { inspectArchiveFile, archiveKey } from '@/lib/model-archive';
import { RecoveryConflict, restoreBytes, reconnectModel } from '@/lib/model-recovery';
import { MODEL_FILE_MAX_MB } from '@/lib/stage-models';
import { contentHashKey } from '@/lib/storage';
import { readModelFile } from '@/lib/stage-model-files';
import { readGlb } from '@/lib/glb';
import { renderModelThumb, ModelTooHeavy } from '@/lib/stage-model-render';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = requireUser(req);
  if (!g.ok) return fail(g.message, g.status);
  try {
    const { id } = await params;
    const model = await getStageModel(id, g.userId);
    if (!model || model.builtin) return fail('找不到可恢复的模型。', 404);
    const limit = MODEL_FILE_MAX_MB * 1024 * 1024;
    const body = await readBodyCapped(new Response(req.body, { headers: req.headers }), limit + 64 * 1024);
    if (!body) return fail('归档过大。', 413);
    let form: FormData;
    try {
      form = await new Response(new Uint8Array(body), {
        headers: { 'content-type': req.headers.get('content-type') || '' },
      }).formData();
    } catch {
      return fail('请选择原始 GLB 文件。', 400);
    }
    if (form.get('expected') !== revisionState(model)) return fail('模型信息已变化，请刷新后重新检查。', 409);
    const upload = form.get('file');
    if (upload !== null && (!(upload instanceof Blob) || !upload.size || upload.size > limit))
      return fail('原件应为不超过 40 MiB 的 GLB。', 400);
    const bytes =
      upload instanceof Blob
        ? Buffer.from(await upload.arrayBuffer())
        : (await inspectArchiveFile(model.url, 'glb')) === 'ready'
          ? await readModelFile(model.url)
          : null;
    if (!bytes) return fail('请选择当时入库的原始 GLB。', 409);
    if (contentHashKey(bytes) !== archiveKey(model.url))
      return fail('文件摘要与原件不一致。如需使用新版本，请导入修订。', 409);
    const parsed = readGlb(bytes);
    if (!parsed.ok) return fail('原件无法安全解析。', 400);
    const png = renderModelThumb(parsed.mesh, model.category, 320, model.yawOffsetDeg);
    req.signal.throwIfAborted();
    const original = await restoreBytes(bytes, 'glb');
    const preview = await restoreBytes(png, 'png');
    const repaired = await reconnectModel(g.userId, model, preview.url, form.get('repairLinks') === 'yes');
    return Response.json(
      {
        repaired,
        reused: original.reused,
        localOnly: original.localOnly || preview.localOnly,
        thumbnail: preview.url,
      },
      { headers },
    );
  } catch (e) {
    if (e instanceof RecoveryConflict) return fail(e.message, 409);
    if (e instanceof ModelTooHeavy) return fail('模型重叠面过多，无法安全重绘。', 422);
    return fail('恢复未完成，请重新检查归档和存储权限。', 503);
  }
}
