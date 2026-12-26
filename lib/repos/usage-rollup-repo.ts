import type { CostSummary } from '../cost-rollup';
import type { DbExecutor } from '../db-driver';

type Bucket = { kind: string; label: string; n: number | string; amount: number | string; seconds: number | string };
const round = (value: number | string) => Math.round(Number(value) * 100) / 100;

/** Aggregate all matching charges in one snapshot. Never load a page of rows and call it the total. */
export async function usageRollup(db: DbExecutor, scope: {
  start: string; end: string; userId: string | null; projectId: string;
}): Promise<CostSummary> {
  const where = ['created_at >= ?', 'created_at <= ?'];
  const values = [scope.start, scope.end];
  if (scope.userId) { where.push('user_id = ?'); values.push(scope.userId); }
  if (scope.projectId) { where.push('project_id = ?'); values.push(scope.projectId); }
  const rows = await db.query<Bucket>(
    `WITH charges AS (
       SELECT COALESCE(NULLIF(TRIM(engine), ''), 'unknown') AS name,
              SUBSTR(created_at,1,10) AS day_key, TRIM(project_id) AS project,
              cost_cny, duration_sec FROM cost_log WHERE ${where.join(' AND ')}
     )
     SELECT 'total' AS kind, '' AS label, COUNT(*) AS n, COALESCE(SUM(cost_cny),0) AS amount, 0 AS seconds FROM charges
     UNION ALL SELECT 'engine', name, COUNT(*), SUM(cost_cny), SUM(duration_sec) FROM charges GROUP BY name
     UNION ALL SELECT 'day', day_key, COUNT(*), SUM(cost_cny), 0 FROM charges GROUP BY day_key
     UNION ALL SELECT 'project', project, COUNT(*), SUM(cost_cny), 0 FROM charges WHERE project <> '' GROUP BY project`,
    values,
  );
  const totals = rows.find(r => r.kind === 'total')!;
  const fields = (r: Bucket) => ({ count: Number(r.n), costCny: round(r.amount) });
  return {
    totals: fields(totals),
    byEngine: rows.filter(r => r.kind === 'engine')
      .map(r => ({ ...fields(r), engine: r.label, durationSecTotal: round(r.seconds) }))
      .sort((a,b) => b.costCny - a.costCny || a.engine.localeCompare(b.engine)),
    byDay: rows.filter(r => r.kind === 'day')
      .map(r => ({ ...fields(r), day: r.label })).sort((a,b) => a.day.localeCompare(b.day)),
    byProject: rows.filter(r => r.kind === 'project')
      .map(r => ({ ...fields(r), projectId: r.label }))
      .sort((a,b) => b.costCny - a.costCny || a.projectId.localeCompare(b.projectId)),
  };
}
