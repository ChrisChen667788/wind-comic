import { requireUser } from '@/lib/auth-guard';
import { getStageModel } from '@/lib/repos/stage-model-repo';
import { readVerifiedMesh } from '@/lib/stage-model-files';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = requireUser(req);
  if (!g.ok) return fail(g.message, g.status);
  try {
    const { id } = await params;
    const model = await getStageModel(id, g.userId);
    if (!model || model.builtin) return fail('找不到可编辑的模型。', 404);
    const mesh = await readVerifiedMesh(model.url);
    if (!mesh) return fail('模型原件无法读取，已保留当前设置。', 409);
    const nodes = new Map<number, string>();
    for (const { node, name } of mesh.parts ?? []) nodes.set(node, name);
    return Response.json(
      {
        url: model.url,
        parts: Array.from(nodes, ([node, name]) => ({ node, name })).sort((a, b) => a.node - b.node),
      },
      { headers },
    );
  } catch {
    return fail('暂时无法读取部件，请重试。', 503);
  }
}
