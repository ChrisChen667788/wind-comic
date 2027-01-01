import { randomUUID } from 'node:crypto';
import { requireProjectAccess } from '@/lib/auth-guard';
import { projectSeat } from '@/lib/project-share';
import { getDbDriver, type DbExecutor } from '@/lib/db-driver';
import { getLatestCandidateSet, getLatestStoryboard, getAsset } from '@/lib/repos/asset-repo';
import { candidateRevision } from '@/lib/candidate-decision';
import { inventorySources } from '@/lib/project-inventory';
export const runtime = 'nodejs';
const send = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
type Context = { params: Promise<{ id: string }> };
const missing = () => send({ error: '没有可比较的已保存候选。' }, 404);
const stale = () => send({ error: '候选已更新，请核对两份选择。' }, 409);
type Tile = { id: string; variantLabel: string; imageUrl: string; index: number };
async function load(tx: DbExecutor, project: string, shot: number, setId?: string) {
  if (!Number.isSafeInteger(shot) || shot < 1) return;
  const row = setId ? await getAsset(setId, tx) : await getLatestCandidateSet(project, shot, tx);
  if (
    !row ||
    row.project_id !== project ||
    row.type !== 'candidate_set' ||
    row.shot_number !== shot ||
    !row.data
  )
    return;
  let data;
  try {
    data = JSON.parse(row.data);
  } catch {
    return;
  }
  if (!Array.isArray(data?.candidates)) return;
  const tiles: Tile[] = data.candidates
    .filter((c: Tile) => typeof c?.id === 'string' && c.id && typeof c.imageUrl === 'string' && c.imageUrl)
    .map((c: Tile, i: number) => ({
      id: c.id,
      index: Number.isSafeInteger(c.index) ? c.index : i,
      variantLabel: typeof c.variantLabel === 'string' ? c.variantLabel : '构图 ' + (i + 1),
      imageUrl: c.imageUrl,
    }))
    .sort((a: Tile, b: Tile) => a.index - b.index);
  if (!tiles.length || tiles.length > 9 || new Set(tiles.map((t) => t.id)).size !== tiles.length) return;
  const board = await getLatestStoryboard(project, shot, tx);
  return {
    row,
    data,
    public: {
      setId: row.id,
      tiles,
      revision: candidateRevision(row, board),
      current: board ? (inventorySources(board)[0] ?? null) : null,
      proposed: tiles.find((t) => t.id === data.reviewChoice?.id)?.id ?? null,
    },
  };
}
export async function GET(req: Request, ctx: Context) {
  const { id } = await ctx.params;
  const auth = await requireProjectAccess(req, id, 'edit');
  if (!auth.ok) return send({ error: auth.message }, auth.status);
  const q = new URL(req.url).searchParams;
  const loaded = await load(getDbDriver(), id, Number(q.get('shot')), q.get('setId') ?? undefined);
  return loaded
    ? send({ ...loaded.public, owner: (await projectSeat(id, auth.userId)) === 'owner' })
    : missing();
}
export async function PATCH(req: Request, ctx: Context) {
  const { id } = await ctx.params;
  const auth = await requireProjectAccess(req, id, 'edit');
  if (!auth.ok) return send({ error: auth.message }, auth.status);
  const body = await req.json().catch(() => null);
  if (
    typeof body?.setId !== 'string' ||
    !body.setId ||
    typeof body.revision !== 'string' ||
    typeof body.pickedId !== 'string'
  )
    return send({ error: '需指定当前批次及选择。' }, 400);
  const db = getDbDriver();
  return db.transaction(async (tx) => {
    const row = await tx.get<{ user_id: string }>(
      'SELECT user_id FROM projects WHERE id=?' + (db.dialect === 'postgres' ? ' FOR UPDATE' : ''),
      [id],
    );
    if (!row) return missing();
    const producer = row.user_id === auth.userId;
    if (
      !producer &&
      !(await tx.get(
        "SELECT id FROM project_collaborators WHERE project_id=? AND user_id=? AND role='editor'",
        [id, auth.userId],
      ))
    )
      return send({ error: '编辑权限已变更。' }, 403);
    const loaded = await load(tx, id, body.shot, body.setId);
    if (!loaded) return missing();
    if (!loaded.public.tiles.some((c) => c.id === body.pickedId))
      return send({ error: '请选择本批候选。' }, 400);
    if (loaded.public.revision !== body.revision) return stale();
    if (loaded.public.proposed && loaded.public.proposed !== body.pickedId && !producer)
      return send({ error: '已有不同推荐，请由制片人确认采用结果。' }, 409);
    const next = JSON.stringify({
      ...loaded.data,
      reviewChoice: { id: body.pickedId, change: randomUUID() },
    });
    const saved = await tx.run(
      "UPDATE project_assets SET data=?,updated_at=? WHERE project_id=? AND id=? AND type='candidate_set' AND shot_number=? AND data=?",
      [next, new Date().toISOString(), id, body.setId, body.shot, loaded.row.data],
    );
    if (saved.changes !== 1) return stale();
    const updated = await load(tx, id, body.shot, body.setId);
    return updated ? send({ ...updated.public, owner: producer }) : stale();
  });
}
