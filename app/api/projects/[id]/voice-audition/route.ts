import { requireProjectAccess } from '@/lib/auth-guard';
import { guardPaidEndpoint } from '@/lib/paid-endpoint-guard';
import { withBudgetHold } from '@/lib/budget-hold';
import {
  AuditionError,
  auditionBoard,
  auditionLine,
  existingSample,
  isCatalogVoice,
  makeSample,
} from '@/lib/voice-audition';

export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
function reply(value: object, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
const failure = (e: unknown) =>
  e instanceof AuditionError
    ? reply({ message: e.message }, e.status)
    : reply({ message: '试音记录暂时无法确认，请刷新核对。' }, 503);
export async function GET(req: Request, { params }: Context) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'view');
  if (!access.ok) return reply({ message: access.message }, access.status);
  const q = new URL(req.url).searchParams;
  try {
    const line = await auditionLine(id, Number(q.get('shot')), q.get('emotion') || '中性');
    return reply(await auditionBoard(id, line));
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'spend');
  if (!access.ok) return reply({ message: access.message }, access.status);
  const body = await req.json().catch(() => null);
  if (
    !isCatalogVoice(body?.voice) ||
    typeof body?.revision !== 'string' ||
    body?.authorized !== true ||
    typeof body.emotion !== 'string'
  )
    return reply({ message: '请选择有使用权的目录音色并确认授权。' }, 400);
  try {
    const line = await auditionLine(id, body.shot, body.emotion);
    if (line.revision !== body.revision)
      throw new AuditionError('台词、朗读稿或试音条件已变化，请重新核对。', 409);
    const prev = await existingSample(id, line, body.voice);
    if (prev?.state === 'ready') return reply(await auditionBoard(id, line));
    if (prev && prev.recordedAt !== body.retryAt)
      throw new AuditionError('已有试音记录，请重新读取后核对。', 409);
    const submit = async () => {
      if (req.signal.aborted) return reply({ message: '已取消，未提交。' }, 409);
      await makeSample(id, access.userId, line, body.voice, prev?.recordedAt);
      return reply(await auditionBoard(id, line), 201);
    };
    if (line.demo) return await submit();
    return await withBudgetHold(async (hold) => {
      const paid = await guardPaidEndpoint(req, { pendingCostCny: line.estimatedCny, hold });
      if (!paid.ok) return paid.response;
      return submit();
    });
  } catch (e) {
    return failure(e);
  }
}
