import { requireProjectAccess } from '@/lib/auth-guard';
import { readMix, storeMix, MixError } from '@/lib/repos/project-mix';
import { readMixSettings } from '@/lib/project-mix';
import { renderMix } from '@/lib/mix-preview';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
const headers = { 'Cache-Control': 'private, no-store' };
const json = (data: object, status = 200) => Response.json(data, { status, headers });
const problem = (e: unknown) =>
  e instanceof MixError
    ? json({ message: e.message }, e.status)
    : json({ message: '混音暂不可用，请重试。' }, 503);
export async function GET(req: Request, { params }: Context) {
  const { id } = await params;
  const guard = await requireProjectAccess(req, id, 'view');
  if (!guard.ok) return json({ message: guard.message }, guard.status);
  try {
    return json({ ...(await readMix(id)).report, edit: (await requireProjectAccess(req, id, 'edit')).ok });
  } catch (e) {
    return problem(e);
  }
}
export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  const guard = await requireProjectAccess(req, id, 'edit');
  if (!guard.ok) return json({ message: guard.message }, guard.status);
  const body = await req.json().catch(() => null);
  const action = body?.action,
    settings = readMixSettings(body?.settings);
  if (
    !['listen', 'compare', 'bed', 'save', 'undo'].includes(action) ||
    typeof body.revision !== 'string' ||
    (action !== 'undo' && (!settings || typeof body.ref !== 'string'))
  )
    return json({ message: '请核对混音参数。' }, 400);
  try {
    const ctx = await readMix(id);
    if (ctx.report.revision !== body.revision)
      throw new MixError('时段、音轨、授权或混音已变更，请重新读取。', 409);
    if (action === 'save' || action === 'undo') {
      await storeMix(id, guard.userId, ctx, action, body.ref, settings);
      return json({ ...(await readMix(id)).report, edit: true });
    }
    const wave = await renderMix(ctx, body.ref, settings!, action, req.signal);
    if (!(await requireProjectAccess(req, id, 'edit')).ok) return json({ message: '项目权限已变化。' }, 403);
    if ((await readMix(id)).report.revision !== body.revision)
      throw new MixError('混音期间素材或授权发生变化，请重新读取。', 409);
    return new Response(wave, {
      headers: {
        ...headers,
        'Content-Type': 'audio/wav',
        'Content-Disposition': 'attachment; filename="mix-' + action + '.wav"',
      },
    });
  } catch (e) {
    return problem(e);
  }
}
