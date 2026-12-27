import { getUserFromRequest } from '@/app/api/auth/lib';
import { getDbDriver } from '@/lib/db-driver';
import { listSeriesEpisodes } from '@/lib/repos/series-repo';
import { reviseFacts, validFact, type SeriesFact } from '@/lib/series-facts';

type Context = { params: Promise<{ id: string }> };
const reply = (body: object, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const conflict = () => reply({ error: '剧集或资料已更新，请重新读取。' }, 409);

async function handle(req: Request, ctx: Context, write: boolean) {
  const owner = getUserFromRequest(req)?.sub;
  if (!owner) return reply({ error: '请先登录。' }, 401);
  const { id } = await ctx.params;
  const episodes = await listSeriesEpisodes(id, owner);
  if (!episodes.length) return reply({ error: '找不到此系列。' }, 404);
  const db = getDbDriver();
  const row = await db.get<{ revision: number; data: string }>(
    'SELECT revision,data FROM series_facts WHERE user_id=? AND series_id=?',
    [owner, id],
  );
  const revision = row?.revision ?? 0;
  let facts: SeriesFact[];
  try {
    facts = row ? JSON.parse(row.data) : [];
    if (!Array.isArray(facts) || !facts.every(validFact)) throw Error();
  } catch {
    return reply({ error: '资料格式异常，请先检查备份。' }, 409);
  }
  if (!write) return reply({ revision, facts });
  const body = await req.json().catch(() => null);
  if (!validFact(body?.fact) || !['set', 'remove'].includes(body?.action))
    return reply({ error: '请填写代号、内容和有效集数。' }, 400);
  if (body.revision !== revision) return conflict();
  const { fact } = body;
  if (body.action === 'remove') {
    if (
      !facts.some(
        (f) =>
          f.kind === fact.kind &&
          f.key === fact.key &&
          f.from === fact.from &&
          f.to === fact.to &&
          f.value === fact.value,
      )
    )
      return conflict();
  } else if (![fact.from, fact.to].every((n) => episodes.some((ep) => ep.episode_number === n))) {
    return reply({ error: '请选择本系列中已有的起止集。' }, 400);
  }
  let updated: SeriesFact[];
  try {
    updated = reviseFacts(facts, fact, body.action === 'remove');
  } catch {
    return reply({ error: '资料区间过多，请先整理。' }, 400);
  }
  const raw = JSON.stringify(updated);
  const result = row
    ? await db.run(
        'UPDATE series_facts SET data=?,revision=revision+1 WHERE user_id=? AND series_id=? AND revision=? AND EXISTS (SELECT 1 FROM projects WHERE user_id=? AND series_id=?)',
        [raw, owner, id, revision, owner, id],
      )
    : await db.run(
        'INSERT INTO series_facts (user_id,series_id,revision,data) SELECT ?,?,1,? WHERE EXISTS (SELECT 1 FROM projects WHERE user_id=? AND series_id=?) ON CONFLICT (user_id,series_id) DO NOTHING',
        [owner, id, raw, owner, id],
      );
  return result.changes === 1 ? reply({ revision: revision + 1, facts: updated }) : conflict();
}
export const GET = (req: Request, ctx: Context) => handle(req, ctx, false);
export const PATCH = (req: Request, ctx: Context) => handle(req, ctx, true);
