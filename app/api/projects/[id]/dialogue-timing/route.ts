import { requireProjectAccess } from '@/lib/auth-guard';
import { projectSeat } from '@/lib/project-share';
import { allowsProjectAction } from '@/lib/project-permissions';
import { currentRecording, RecordingError, saveDelivery } from '@/lib/dialogue-recording';

export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
const reply = (value: object, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
const failure = (e: unknown) =>
  e instanceof RecordingError
    ? reply({ message: e.message }, e.status)
    : reply({ message: '暂时无法处理录音，活动版未更改。' }, 503);
export async function GET(req: Request, { params }: Context) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'view');
  if (!access.ok) return reply({ message: access.message }, access.status);
  try {
    const seat = await projectSeat(id, access.userId);
    if (!seat) return reply({ message: '项目权限已变更。' }, 403);
    const { line, pcm, revision } = await currentRecording(
      id,
      Number(new URL(req.url).searchParams.get('shot')),
      req.signal,
    );
    return reply({
      text: line.text,
      revision,
      edit: allowsProjectAction(seat, 'edit'),
      pcm: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64'),
    });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return reply({ message: access.message }, access.status);
  const body = await req.json().catch(() => null);
  if (
    typeof body?.revision !== 'string' ||
    !/^[0-9a-f]{64}$/.test(body.revision) ||
    !Array.isArray(body.marks) ||
    body.marks.length > 24
  )
    return reply({ message: '请核对原声版本和气口标记。' }, 400);
  try {
    return reply(await saveDelivery(id, body.shotNumber, body.revision, body.marks, req.signal), 201);
  } catch (e) {
    return failure(e);
  }
}
