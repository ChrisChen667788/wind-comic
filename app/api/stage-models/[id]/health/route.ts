import { requireUser } from '@/lib/auth-guard';
import { getStageModel } from '@/lib/repos/stage-model-repo';
import { auditModelArchive } from '@/lib/model-archive';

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
    if (!model || model.builtin) return fail('找不到可检查的模型。', 404);
    return Response.json(await auditModelArchive(g.userId, model), { headers });
  } catch {
    return fail('无法完成归档检查，请重试。', 503);
  }
}
