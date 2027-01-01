import { getUserFromRequest } from '@/app/api/auth/lib';
import { getOwnedProject } from '@/lib/repos/project-repo';
import { readBodyCapped } from '@/lib/asset-storage';
import { currentRecording, RecordingError } from '@/lib/dialogue-recording';
import { importManual, manualDeclaration, maxUpload } from '@/lib/manual-dialogue';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
const reply = (body: object, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
function failure(e: unknown) {
  return e instanceof RecordingError
    ? reply({ message: e.message }, e.status)
    : reply({ message: '未能导入，请核对版本列表。活动录音未被覆盖。' }, 503);
}
export async function GET(req: Request, { params }: Context) {
  const { id } = await params;
  const user = getUserFromRequest(req);
  if (!user) return reply({ message: '请先登录。' }, 401);
  if (!(await getOwnedProject(id, user.sub))) return reply({ message: '仅制片人可导入补录。' }, 403);
  try {
    const s = await currentRecording(id, Number(new URL(req.url).searchParams.get('shot')), req.signal);
    return reply({
      revision: s.revision,
      text: s.line.text,
      speaker: s.line.speaker,
      declaration: manualDeclaration,
    });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  const user = getUserFromRequest(req);
  if (!user) return reply({ message: '请先登录。' }, 401);
  if (!(await getOwnedProject(id, user.sub))) return reply({ message: '仅制片人可导入补录。' }, 403);
  if (req.headers.get('x-recording-consent') !== 'project-dialogue-v1')
    return reply({ message: '请先确认录音授权。' }, 422);
  const q = new URL(req.url).searchParams;
  const shotNumber = Number(q.get('shot')),
    offsetMs = Number(q.get('offset'));
  const revision = req.headers.get('if-match') || '';
  if (
    !Number.isSafeInteger(shotNumber) ||
    shotNumber < 1 ||
    !q.has('offset') ||
    !Number.isSafeInteger(offsetMs) ||
    offsetMs < 0 ||
    offsetMs > 10000 ||
    !/^[0-9a-f]{64}$/.test(revision)
  )
    return reply({ message: '请核对镜号、入点或原声版本。' }, 400);
  if (!req.body) return reply({ message: '缺少录音文件。' }, 400);
  try {
    const bytes = await readBodyCapped(new Response(req.body, { headers: req.headers }), maxUpload);
    if (!bytes) return reply({ message: '录音不得超过 16 MB。' }, 413);
    if (!bytes.length) return reply({ message: '录音为空。' }, 400);
    return reply(
      await importManual({
        projectId: id,
        owner: user.sub,
        shotNumber,
        offsetMs,
        revision,
        bytes,
        signal: req.signal,
      }),
      201,
    );
  } catch (e) {
    return failure(e);
  }
}
