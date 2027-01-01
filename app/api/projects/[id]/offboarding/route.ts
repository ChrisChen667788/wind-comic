import { createHash } from 'node:crypto';
import { getDbDriver } from '@/lib/db-driver';
import { requireUser } from '@/lib/auth-guard';
import { projectSeat } from '@/lib/project-share';
type Context = { params: Promise<{ id: string }> };
const reply = (body: unknown, status = 200) =>
  Response.json(body, { headers: { 'Cache-Control': 'private, no-store' }, status });
const stale = () => reply({ message: '成员或链接有变动，请重新预览。' }, 409);

export async function GET(req: Request, ctx: Context) {
  const auth = requireUser(req);
  if (!auth.ok) return reply({ message: auth.message }, auth.status);
  const { id } = await ctx.params;
  const seat = await projectSeat(id, auth.userId);
  return reply({ account: auth.userId, seat }, seat ? 200 : 403);
}

async function handle(req: Request, ctx: Context, commit: boolean) {
  const auth = requireUser(req);
  if (!auth.ok) return reply({ message: auth.message }, auth.status);
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const member = body?.member;
  if (
    typeof member !== 'string' ||
    !member ||
    member === auth.userId ||
    (commit && (!body.revision || body.revokeLinks !== true))
  )
    return reply({ message: '请先选择其他成员并确认收回链接。' }, 400);
  const db = getDbDriver();
  const lock = commit && db.dialect === 'postgres' ? ' FOR UPDATE' : '';
  try {
    return await db.transaction(async (tx) => {
      const project = await tx.get<{ share_token: string | null }>(
        'SELECT share_token FROM projects WHERE id=? AND user_id=?' + lock,
        [id, auth.userId],
      );
      if (!project) return reply({ message: '仅制片人可办理离组。' }, 403);
      // Prevent a second acceptance of any currently issued invitation racing with removal.
      const invites = await tx.query<{ token: string }>(
        'SELECT token FROM project_share_tokens WHERE project_id=? ORDER BY token' + lock,
        [id],
      );
      const person = await tx.get<{ id: string; role: string; joined_at: string }>(
        'SELECT id,role,joined_at FROM project_collaborators WHERE project_id=? AND user_id=?' + lock,
        [id, member],
      );
      if (!person) return stale();
      const screenings = await tx.query<{ id: string }>(
        'SELECT id FROM project_screenings WHERE project_id=? AND secret_digest IS NOT NULL ORDER BY id' +
          lock,
        [id],
      );
      const revision = createHash('sha256')
        .update(JSON.stringify([id, member, person, project, invites, screenings]))
        .digest('hex');
      const counts = {
        invitations: invites.length,
        publicLink: project.share_token ? 1 : 0,
        screenings: screenings.length,
      };
      if (!commit) return reply({ ...counts, revision });
      if (revision !== body.revision) return stale();
      const removed = await tx.run(
        'DELETE FROM project_collaborators WHERE id=? AND project_id=? AND user_id=?',
        [person.id, id, member],
      );
      if (removed.changes !== 1) throw new Error('membership');
      const revoked = await tx.run('DELETE FROM project_share_tokens WHERE project_id=?', [id]);
      const ended = await tx.run(
        'DELETE FROM project_screenings WHERE project_id=? AND secret_digest IS NOT NULL',
        [id],
      );
      const disabled = await tx.run(
        'UPDATE projects SET share_token=NULL,share_created_at=NULL WHERE id=? AND user_id=?',
        [id, auth.userId],
      );
      if (
        revoked.changes !== counts.invitations ||
        ended.changes !== counts.screenings ||
        disabled.changes !== 1
      )
        throw new Error('links');
      return reply({ removed: true, ...counts });
    });
  } catch {
    return reply({ message: '未能确认离组结果，请重新读取成员列表。' }, 409);
  }
}
export const POST = (req: Request, ctx: Context) => handle(req, ctx, false);
export const PATCH = (req: Request, ctx: Context) => handle(req, ctx, true);
