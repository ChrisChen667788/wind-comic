import { requireProjectAccess } from '@/lib/auth-guard';
import { projectTracks } from '@/lib/repos/audio-measure';
import { probeSound, ProbeFailure } from '@/lib/audio-probe';
import { readLocalMedia } from '@/lib/handoff-media';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
const json = (data: object, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
export async function GET(req: Request, { params }: Context) {
  const { id } = await params;
  const guard = await requireProjectAccess(req, id, 'view');
  if (!guard.ok) return json({ message: guard.message }, guard.status);
  try {
    return json({
      tracks: (await projectTracks(id)).tracks,
      edit: (await requireProjectAccess(req, id, 'edit')).ok,
    });
  } catch {
    return json({ message: '无法读取音轨，请重试。' }, 503);
  }
}
export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  const guard = await requireProjectAccess(req, id, 'edit');
  if (!guard.ok) return json({ message: guard.message }, guard.status);
  const body = await req.json().catch(() => null);
  if (typeof body?.ref !== 'string' || typeof body.revision !== 'string')
    return json({ message: '请选择要检查的音轨。' }, 400);
  try {
    const { tracks, inputs } = await projectTracks(id);
    const current = tracks.find((t) => t.ref === body.ref);
    if (!current || current.revision !== body.revision)
      return json({ message: '音轨已变化，请重新读取。' }, 409);
    const source = inputs.get(body.ref);
    if (!source) return json({ message: current.issue || '音轨不可用。' }, 422);
    const input = await readLocalMedia(source.url, req.signal);
    if (input.state !== 'ready')
      return json(
        {
          message:
            input.state === 'too-large' ? '音频或成片超过 48 MB，请按片段检查。' : '本机文件丢失或不可读。',
        },
        422,
      );
    if (body.at !== undefined && (!Number.isSafeInteger(body.at) || body.at < 0))
      return json({ message: '时间位置无效。' }, 400);
    const report = await probeSound(input.bytes, req.signal, body.at);
    if (!(await requireProjectAccess(req, id, 'edit')).ok) return json({ message: '项目权限已变化。' }, 403);
    const refreshed = (await projectTracks(id)).tracks.find((t) => t.ref === current.ref);
    if (refreshed?.revision !== current.revision)
      return json({ message: '音轨或授权已变化，请重新读取。' }, 409);
    if (report instanceof Uint8Array)
      return new Response(report, {
        headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'private, no-store' },
      });
    return json({ report });
  } catch (e) {
    return e instanceof ProbeFailure
      ? json({ message: e.message }, 422)
      : json({ message: '测量未完成，请重试。' }, 503);
  }
}
