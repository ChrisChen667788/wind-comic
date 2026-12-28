import { getUserFromRequest } from '@/app/api/auth/lib';
import { getDbDriver } from '@/lib/db-driver';
import { calendarView } from '@/lib/repos/series-look-repo';
import { updateCalendar, identifier } from '@/lib/series-looks';

type Context = { params: Promise<{ id: string }> };
const reply = (body: object, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const conflict = () => reply({ error: '资料已变化，请重新读取后再保存。' }, 409);

async function handle(req: Request, ctx: Context, write: boolean) {
  const user = getUserFromRequest(req)?.sub;
  if (!user) return reply({ error: '请先登录。' }, 401);
  const { id } = await ctx.params;
  const body = write ? await req.json().catch(() => null) : null;
  const selected = write ? body?.project : (new URL(req.url).searchParams.get('project') ?? undefined);
  if ((write || selected !== undefined) && !identifier(selected))
    return reply({ error: '请选择剧集。' }, 400);
  try {
    const view = await calendarView(user, id, selected);
    if (!view) return reply({ error: '找不到此系列或剧集。' }, 404);
    if (!write) return reply(view);
    if (body.revision !== view.revision) return conflict();
    const next = updateCalendar(view, body);
    if (!next) return reply({ error: '请检查剧情日、镜头与本系列角色素材。' }, 400);
    const db = getDbDriver(),
      raw = JSON.stringify(next);
    const check = 'EXISTS (SELECT 1 FROM projects WHERE user_id=? AND series_id=? AND id=?)';
    const result = view.revision
      ? await db.run(
          'UPDATE series_looks SET data=?,revision=revision+1 WHERE user_id=? AND series_id=? AND revision=? AND ' +
            check,
          [raw, user, id, view.revision, user, id, view.project],
        )
      : await db.run(
          'INSERT INTO series_looks (user_id,series_id,revision,data) SELECT ?,?,1,? WHERE ' +
            check +
            ' ON CONFLICT (user_id,series_id) DO NOTHING',
          [user, id, raw, user, id, view.project],
        );
    return result.changes === 1 ? reply({ ...view, ...next, revision: view.revision + 1 }) : conflict();
  } catch {
    return reply({ error: '造型资料暂时无法读取或保存，请核对剧本镜号后重新读取。' }, 503);
  }
}
export const GET = (req: Request, ctx: Context) => handle(req, ctx, false);
export const PATCH = (req: Request, ctx: Context) => handle(req, ctx, true);
