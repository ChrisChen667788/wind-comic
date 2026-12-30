import { requireUser } from '@/lib/auth-guard';
import { getDbDriver } from '@/lib/db-driver';
import { getStageModel } from '@/lib/repos/stage-model-repo';
import { modelCreditLines } from '@/lib/repos/stage-credit-report';
import { revisionGroup } from '@/lib/model-revision';
import { readVerifiedMesh } from '@/lib/stage-model-files';
import { ModelTooHeavy, renderModelPair } from '@/lib/stage-model-render';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });

export async function GET(req: Request) {
  const g = requireUser(req);
  if (!g.ok) return fail(g.message, g.status);
  const query = new URL(req.url).searchParams;
  const l = query.get('left'),
    r = query.get('right');
  if (!l || !r || l === r || l.length > 128 || r.length > 128) return fail('请选择两个不同模型。', 400);
  try {
    const [left, right] = await Promise.all([getStageModel(l, g.userId), getStageModel(r, g.userId)]);
    if (!left || !right || left.builtin || right.builtin) return fail('找不到可比较的模型。', 404);
    if (left.category !== right.category || revisionGroup(left) !== revisionGroup(right))
      return fail('请先把同一类别的两个模型放进同一组。', 409);
    const a = await readVerifiedMesh(left.url);
    const b = await readVerifiedMesh(right.url);
    if (!a || !b) return fail('模型文件缺失、已变化或无法读取，请核对原件。', 409);
    const images = renderModelPair(left, right, a, b);
    const lines = await modelCreditLines(getDbDriver(), g.userId, l, r);
    const models = [left, right].map(({ id, name, size, grade, triangles }, i) => ({
      id,
      name,
      size,
      grade,
      triangles,
      credits: lines.get(id) ?? [],
      image: 'data:image/png;base64,' + images[i].toString('base64'),
    }));
    return Response.json({ models }, { headers });
  } catch (e) {
    if (e instanceof ModelTooHeavy) return fail('面片重叠过多，清理模型后再试。', 422);
    return fail('暂时无法比较，请稍后重试。', 503);
  }
}
