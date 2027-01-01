import { getDbDriver, type DbExecutor } from '../db-driver';
import { SubmissionPaused } from '../video-submission';
import { videoRatePerSec } from '../budget-estimate';

export function estimateOpenVideo(provider: string, seconds?: number) {
  if (!Number.isFinite(seconds) || !seconds || seconds <= 0 || seconds > 86400) return null;
  const amount = videoRatePerSec(provider) * seconds;
  return Number.isFinite(amount) && amount > 0 ? Math.ceil(amount * 100) / 100 : null;
}

// Serialize a pause and a reservation. Release the lock before contacting any provider.
export async function withVideoControl<T>(project: string, action: (tx: DbExecutor) => Promise<T>) {
  const db = getDbDriver();
  return db.transaction(async (tx) => {
    if (db.dialect === 'postgres') await tx.get('SELECT pg_advisory_xact_lock(7825,hashtext(?))', [project]);
    return action(tx);
  });
}
async function control(project: string, db: DbExecutor) {
  return (
    (await db.get<{ paused: number; revision: number }>(
      'SELECT paused,revision FROM project_video_controls WHERE project_id=?',
      [project],
    )) ?? { paused: 0, revision: 0 }
  );
}
export async function videoPaused(project: string) {
  return !!(await control(project, getDbDriver())).paused;
}
export async function requireOpenVideo(project: string, db: DbExecutor = getDbDriver()) {
  if ((await control(project, db)).paused) throw new SubmissionPaused();
}
export async function setVideoPause(project: string, owner: string, pause: boolean, revision: number) {
  if (!Number.isSafeInteger(revision) || revision < 0) return false;
  return withVideoControl(project, async (tx) => {
    const prev = await control(project, tx);
    if (prev.revision !== revision || !!prev.paused === pause) return false;
    const changed = await tx.run(
      `INSERT INTO project_video_controls(project_id,paused,revision)
       SELECT id,?,1 FROM projects WHERE id=? AND user_id=? AND (?=0 OR EXISTS
         (SELECT 1 FROM project_video_controls prev WHERE prev.project_id=projects.id AND prev.revision=?))
       ON CONFLICT(project_id) DO UPDATE SET paused=excluded.paused,revision=project_video_controls.revision+1
       WHERE project_video_controls.revision=?`,
      [pause ? 1 : 0, project, owner, revision, revision, revision],
    );
    return changed.changes === 1;
  });
}

// These are operator notes, independent of the provider's receipt. Even a confirmed
// cancellation cannot close an open ticket or overwrite an eventual result.
export async function noteVideoCancellation(
  project: string,
  owner: string,
  id: string,
  updated: string,
  confirm: boolean,
) {
  const changed = await getDbDriver().run(
    `UPDATE project_video_submissions SET cancellation=?
     WHERE id=? AND project_id=? AND updated_at=? AND COALESCE(cancellation,'')=?
       AND status IN ('accepted','uncertain')
       AND EXISTS (SELECT 1 FROM projects p WHERE p.id=project_video_submissions.project_id AND p.user_id=?)`,
    [confirm ? 'confirmed' : 'requested', id, project, updated, confirm ? 'requested' : '', owner],
  );
  return changed.changes === 1;
}
const pending = "status IN ('sending','accepted','uncertain')";
const pageSize = 200;
export function parseOrderPage(params: URLSearchParams): number | null {
  const values = params.getAll('page');
  if (!values.length) return 1;
  if (values.length !== 1 || !/^[1-9][0-9]*$/.test(values[0])) return null;
  const page = Number(values[0]);
  return Number.isSafeInteger((page - 1) * pageSize) ? page : null;
}

export async function videoControl(project: string, page = 1) {
  const db = getDbDriver();
  const current = await control(project, db);
  const totals = await db.get<{
    total: number | string;
    priced: number | string;
    estimate: number | string | null;
  }>(
    `SELECT COUNT(*) AS total,COUNT(estimate_cny) AS priced,SUM(estimate_cny) AS estimate FROM project_video_submissions WHERE project_id=? AND ${pending}`,
    [project],
  );
  const rows = await db.query<{
    id: string;
    shot_number: number;
    status: string;
    cancellation: string | null;
    updated_at: string;
  }>(
    `SELECT id,shot_number,status,cancellation,updated_at FROM project_video_submissions
   WHERE project_id=? AND (${pending} OR cancellation IS NOT NULL)
   ORDER BY CASE WHEN ${pending} THEN 0 ELSE 1 END,updated_at DESC,id LIMIT ? OFFSET ?`,
    [project, pageSize + 1, (page - 1) * pageSize],
  );
  const total = Number(totals?.total || 0);
  const priced = Number(totals?.priced || 0);
  const amount = Number(totals?.estimate);
  return {
    paused: !!current.paused,
    revision: current.revision,
    total,
    unknown: total - priced,
    estimate: priced && Number.isFinite(amount) ? Math.round(amount * 100) / 100 : null,
    rows: rows.slice(0, pageSize),
    hasMore: rows.length > pageSize,
  };
}
