import { requireProjectAccess } from '@/lib/auth-guard';
import { projectSeat } from '@/lib/project-share';
import { readHandoffBody } from '@/lib/handoff-request';
import {
  versions,
  decideVersion,
  DecisionDenied,
  InvalidTarget,
  VersionChanged,
} from '@/lib/repos/client-versions';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ id: string; kitId: string }> };
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (message: string, status: number) => Response.json({ message }, { status, headers });
function failure(e: unknown) {
  if (e instanceof InvalidTarget) return json('请核对市场、语言、目标画幅、时长上限和内部意见。', 400);
  if (e instanceof DecisionDenied) return json('只有制片人可登记客户决定。', 403);
  if (e instanceof VersionChanged)
    return json('版本、成片或授权已变化，请刷新后核对。仅可导出当前已通过且授权齐备的版本。', 409);
  return json('版本状态暂时无法确认，请刷新重试。', 503);
}
export async function GET(req: Request, { params }: Context) {
  const { id, kitId } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return json(access.message, access.status);
  try {
    const { report } = await versions(
      id,
      kitId,
      (await projectSeat(id, access.userId)) === 'owner',
      req.signal,
    );
    const again = await requireProjectAccess(req, id, 'edit');
    if (!again.ok) return json(again.message, again.status);
    return Response.json(report, { headers });
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: Request, { params }: Context) {
  const { id, kitId } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return json(access.message, access.status);
  let body;
  try {
    body = JSON.parse((await readHandoffBody(req, 8192)).toString('utf8'));
  } catch {
    return json('请核对版本资料。', 400);
  }
  try {
    const seat = await projectSeat(id, access.userId);
    if (seat !== 'owner' && seat !== 'editor') throw new DecisionDenied();
    const out = await decideVersion(
      id,
      kitId,
      seat === 'owner',
      body,
      req.signal,
      async () => (await projectSeat(id, access.userId)) === seat,
    );
    if (!out.card) return Response.json(out, { headers });
    const again = await requireProjectAccess(req, id, 'export');
    if (!again.ok) return json(again.message, again.status);
    return Response.json(out.card, {
      headers: { ...headers, 'Content-Disposition': 'attachment; filename="client-version.json"' },
    });
  } catch (e) {
    return failure(e);
  }
}
