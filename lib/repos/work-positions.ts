import { getDbDriver, type DbExecutor } from '../db-driver';
import { pickScriptAsset } from '../script-asset';
import { shotNumbers, workProgress, type WorkPosition } from '../work-positions';
import { listAssetsByType, listProjectAssets, type AssetRow } from './asset-repo';
import { readBoardChecks } from './board-lock';
import { projectSeat } from '../project-share';
type Visit = { id: string; membership: string; shot: number; title: string; episode_number: number | null };
async function numbers(id: string, rows: AssetRow[], db: DbExecutor) {
  const primary = pickScriptAsset(rows.filter((a) => a.type === 'script')).row;
  const script = primary?.data ? JSON.parse(primary.data) : null;
  if (Array.isArray(script?.shots) && script.shots.length) return shotNumbers(script.shots);
  const project = await db.get<{ script_data: string | null }>(
    'SELECT script_data FROM projects WHERE id=?',
    [id],
  );
  return shotNumbers(project?.script_data ? JSON.parse(project.script_data)?.shots : []);
}
async function membership(id: string, user: string, db: DbExecutor) {
  const row = await db.get<{ user_id: string; member: string | null }>(
    `SELECT p.user_id,c.id AS member FROM projects p LEFT JOIN project_collaborators c
 ON c.project_id=p.id AND c.user_id=? AND c.role IN ('editor','viewer','commenter')
 WHERE p.id=? AND p.status<>'archived'`,
    [user, id],
  );
  return row?.user_id === user ? 'owner' : row?.member ? 'member:' + row.member : null;
}
// Personal reading position only. Never touch project.updated_at or resume a generation job.
export async function rememberPosition(user: string, id: string, shot: number) {
  if (!Number.isSafeInteger(shot) || shot < 1 || shot > 2147483647) return false;
  const db = getDbDriver();
  return db.transaction(async (tx) => {
    const member = await membership(id, user, tx);
    if (!member || !(await numbers(id, await listAssetsByType(id, 'script', tx), tx)).includes(shot))
      return false;
    await tx.run(
      `INSERT INTO project_work_positions(project_id,user_id,membership,shot,visited_at)
    VALUES (?,?,?,?,?) ON CONFLICT(project_id,user_id) DO UPDATE SET
    shot=excluded.shot,membership=excluded.membership,visited_at=excluded.visited_at`,
      [id, user, member, shot, new Date().toISOString()],
    );
    return true;
  });
}
export async function recentPositions(user: string) {
  const db = getDbDriver();
  const visits = await db.query<Visit>(
    `SELECT p.id,p.title,p.episode_number,w.membership,w.shot
 FROM project_work_positions w JOIN projects p ON p.id=w.project_id
 LEFT JOIN project_collaborators c ON c.project_id=p.id AND c.user_id=w.user_id
 WHERE w.user_id=? AND p.status<>'archived'
 AND ((p.user_id=w.user_id AND w.membership='owner') OR (p.user_id<>w.user_id AND c.role IN ('editor','viewer','commenter') AND w.membership='member:'||c.id))
 ORDER BY w.visited_at DESC,p.id LIMIT 3`,
    [user],
  );
  const cards: WorkPosition[] = [];
  for (const v of visits) {
    const assets = await listProjectAssets(v.id, db);
    let shots: number[];
    try {
      shots = await numbers(v.id, assets, db);
    } catch (e) {
      if (e instanceof SyntaxError) continue;
      throw e;
    }
    const checks = await readBoardChecks(v.id, assets);
    const seat = await projectSeat(v.id, user);
    if (!seat || (await membership(v.id, user, db)) !== v.membership) continue;
    cards.push({
      id: v.id,
      title: v.title,
      episode: v.episode_number,
      editable: seat === 'owner' || seat === 'editor',
      ...workProgress(shots, checks, v.shot),
    });
  }
  return cards;
}
