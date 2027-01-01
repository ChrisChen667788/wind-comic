import { requireProjectAccess } from '@/lib/auth-guard';
import { assignmentSheet, choices, readChoices, saveChoices } from '@/lib/voice-assignment';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };
const reply = (data: object, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function GET(request: Request, { params }: Context) {
  const { id } = await params;
  const access = await requireProjectAccess(request, id, 'view');
  if (!access.ok) return reply({ message: access.message }, access.status);
  try {
    const overrides = await readChoices(id);
    if (new URL(request.url).searchParams.get('plan') !== '1') return reply({ overrides });
    return reply({ overrides, sheet: await assignmentSheet(id, access.userId, overrides) });
  } catch {
    return reply({ message: '暂时无法读取项目音色，请重试。' }, 503);
  }
}

export async function POST(request: Request, { params }: Context) {
  const { id } = await params;
  const access = await requireProjectAccess(request, id, 'edit');
  if (!access.ok) return reply({ message: access.message }, access.status);
  const data = await request.json().catch(() => null);
  const overrides = choices(data?.overrides);
  if (!overrides) return reply({ message: '请核对角色和音色。' }, 400);
  try {
    const { status, ...body } = await saveChoices(id, access.userId, overrides, data.revision);
    return reply(body, status);
  } catch {
    return reply({ message: '音色未保存，请稍后重试。' }, 503);
  }
}
