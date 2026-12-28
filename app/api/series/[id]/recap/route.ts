import { getUserFromRequest } from '@/app/api/auth/lib';
import { getDbDriver } from '@/lib/db-driver';
import { listSeriesEpisodesFull } from '@/lib/repos/series-repo';
import { buildSeriesRecap } from '@/lib/series-recap';
import { assembleRecap } from '@/lib/recap-review';
import { recapSources } from '@/lib/recap-sources';

type Context = { params: Promise<{ id: string }> };
const reply = (data: object, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
const conflict = () => reply({ error: '集序、前情原文或审核记录有更新，请重新读取。' }, 409);

async function handle(req: Request, ctx: Context, write: boolean) {
  const user = getUserFromRequest(req)?.sub;
  if (!user) return reply({ error: '请先登录。' }, 401);
  const { id } = await ctx.params;
  const body = write ? await req.json().catch(() => null) : null;
  const requested = write ? body?.project : new URL(req.url).searchParams.get('project');
  const rows = await listSeriesEpisodesFull(id, user);
  const episodes = rows.flatMap((e) =>
    e.episode_number && e.episode_number > 0 ? [{ project: e.id, number: e.episode_number }] : [],
  );
  const project = requested ?? (!write ? (episodes[1]?.project ?? episodes[0]?.project) : undefined);
  const target = rows.find((e) => e.id === project && e.episode_number && e.episode_number > 0);
  if (!target) return reply({ error: '找不到此系列或剧集。' }, 404);
  const snapshot = recapSources(rows, target);
  if (write) {
    if (body?.revision !== snapshot.revision) return conflict();
    const chosen = body?.chosen;
    if (chosen !== null && assembleRecap(snapshot.excerpts, chosen) === null)
      return reply({ error: '只可保留前序集的原文片段，最多 100 段、1,600 字。' }, 400);
    const value = chosen === null ? null : JSON.stringify({ digest: snapshot.digest, chosen });
    const old = target.recap_review;
    const r = await getDbDriver().run(
      'UPDATE projects SET recap_review=? WHERE user_id=? AND series_id=? AND id=? AND episode_number=? AND recap_review ' +
        (old == null ? 'IS NULL' : '=?'),
      [value, user, id, project, target.episode_number, ...(old == null ? [] : [old])],
    );
    if (r.changes !== 1) return conflict();
    target.recap_review = value;
  }
  const { revision, excerpts, chosen, stale } = write ? recapSources(rows, target) : snapshot;
  return reply({
    project,
    number: target.episode_number,
    episodes,
    revision,
    excerpts,
    chosen,
    stale,
    automatic: buildSeriesRecap(rows, target.episode_number),
  });
}
export const GET = (req: Request, ctx: Context) => handle(req, ctx, false);
export const PATCH = (req: Request, ctx: Context) => handle(req, ctx, true);
