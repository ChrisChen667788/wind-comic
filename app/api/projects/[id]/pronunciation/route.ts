import { requireProjectAccess } from '@/lib/auth-guard';
import { projectSeat } from '@/lib/project-share';
import { allowsProjectAction } from '@/lib/project-permissions';
import { projectReadings, saveReadings } from '@/lib/repos/pronunciation';
import { parseReadings, readingDecision } from '@/lib/pronunciation';
import { loadDialogueShots } from '@/lib/voice-retake';

export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
const reply = (body: object, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
export async function GET(req: Request, { params }: Context) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'view');
  if (!access.ok) return reply({ message: access.message }, access.status);
  try {
    const [dict, shots, seat] = await Promise.all([
      projectReadings(id),
      loadDialogueShots(id),
      projectSeat(id, access.userId),
    ]);
    if (!seat) return reply({ message: '项目权限已变更。' }, 403);
    return reply({
      ...dict,
      edit: allowsProjectAction(seat, 'edit'),
      lines: shots.map(({ shotNumber, text }) => ({ shotNumber, text })),
    });
  } catch {
    return reply({ message: '无法读取发音词典或对白，重试后再修改。' }, 503);
  }
}
export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return reply({ message: access.message }, access.status);
  const data = await req.json().catch(() => null);
  const entries = parseReadings(data?.entries);
  if (!entries || typeof data?.revision !== 'string' || !data.revision)
    return reply({ message: '请检查重复词、读法及词典版本。' }, 400);
  try {
    const { status, ...body } = await saveReadings(id, access.userId, entries, data.revision);
    return reply(body, status);
  } catch {
    return reply({ message: '词典保存失败，已保留原有词条。' }, 503);
  }
}

export async function PATCH(req: Request, { params }: Context) {
  const { id } = await params;
  const access = await requireProjectAccess(req, id, 'edit');
  if (!access.ok) return reply({ message: access.message }, access.status);
  const body = await req.json().catch(() => null);
  const change = readingDecision(body?.decision);
  if (!change || typeof body?.revision !== 'string' || !body.revision)
    return reply({ message: '请核对词条和试听区间。' }, 400);
  try {
    const { status, ...result } = await saveReadings(id, access.userId, null, body.revision, change);
    return reply(result, status);
  } catch {
    return reply({ message: '保存失败，原有读音保持不变。' }, 503);
  }
}
