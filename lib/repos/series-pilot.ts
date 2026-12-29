import { createHash } from 'node:crypto';
import { getDbDriver, type DbExecutor } from '@/lib/db-driver';
import type { EpisodeRow } from './series-repo';

type PilotRow = { project_id: string; attempt: string; decision: string; cohort: string };
type Phase = 'running' | 'review' | 'approved' | 'rejected' | 'retry' | 'changed';
export interface SeriesPilot {
  project: string;
  attempt: string;
  phase: Phase;
  // Identifies the exact cut seen by the reviewer, without exposing storage URLs.
  cut: string | null;
  url?: string;
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const cohort = (eps: EpisodeRow[]) =>
  hash(eps.map((e) => [e.id, e.episode_number]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));

export async function readPilot(
  series: string,
  user: string,
  eps: EpisodeRow[],
  db: DbExecutor = getDbDriver(),
): Promise<SeriesPilot | null> {
  const row = await db.get<PilotRow>(
    'SELECT project_id,attempt,decision,cohort FROM series_pilots WHERE user_id=? AND series_id=?',
    [user, series],
  );
  if (!row) return null;
  const project = row.project_id,
    attempt = row.attempt;
  const result = (phase: Phase, cut: string | null = null) => ({ project, attempt, phase, cut });
  const ep = eps.find((e) => e.id === project);
  if (!ep) return result('changed');
  // Approval covers both the episode selection and the reviewed media record.
  // Keep checking it during batch claims even after the pilot's project leaves draft.
  const approved = row.decision === 'approved';
  if (!approved) {
    if (cohort(eps) !== row.cohort) return result('changed');
    if (ep.status === 'active') return result('running');
    if (row.decision === 'rejected') return result('rejected');
    if (ep.status !== 'draft') return result('retry');
  }
  const film = await db.get<{ id: string; data: string; media_urls: string | null }>(
    "SELECT id,data,media_urls FROM project_assets WHERE project_id=? AND type='pilot_video' ORDER BY updated_at DESC,id DESC LIMIT 1",
    [project],
  );
  if (film) {
    try {
      const meta = JSON.parse(film.data),
        url = JSON.parse(film.media_urls || '[]')[0];
      if (
        meta?.pilotAttempt === attempt &&
        typeof url === 'string' &&
        /^(?:\/api\/serve-file\?|https?:\/\/)/.test(url)
      ) {
        const cut = hash([film.id, film.data, film.media_urls]);
        if (approved) return result(row.cohort === hash([cohort(eps), cut]) ? 'approved' : 'changed');
        return { ...result('review', cut), url };
      }
    } catch {
      /* A partially saved or older cut must never unlock a batch. */
    }
  }
  return result(approved ? 'changed' : 'retry');
}

// Serialize batch starts, pilot starts and reviewer decisions across Node processes.
// PostgreSQL takes the row locks in a consistent order. SQLite serializes writes.
async function lockEpisodes(db: DbExecutor, series: string, user: string) {
  const sql =
    'SELECT id,episode_number,status FROM projects WHERE series_id=? AND user_id=? ORDER BY episode_number,id';
  if (getDbDriver().dialect === 'sqlite')
    await db.run('UPDATE projects SET status=status WHERE series_id=? AND user_id=?', [series, user]);
  return db.query<EpisodeRow>(sql + (getDbDriver().dialect === 'postgres' ? ' FOR UPDATE' : ''), [
    series,
    user,
  ]);
}
export function pilotTarget<T extends EpisodeRow>(eps: T[], state: SeriesPilot | null) {
  if (eps.some((e) => e.status === 'active') || state?.phase === 'review' || state?.phase === 'approved')
    return;
  return (
    eps.find((e) => e.id === state?.project && (e.status === 'draft' || e.status === 'failed')) ??
    eps.find((e) => e.status === 'draft' || e.status === 'failed')
  );
}
export async function decidePilot(
  series: string,
  user: string,
  attempt: string,
  cut: string,
  approve: boolean,
) {
  return getDbDriver().transaction(async (db) => {
    const eps = await lockEpisodes(db, series, user);
    if (!eps.length) return 404;
    const current = await readPilot(series, user, eps, db);
    if (current?.phase !== 'review' || current.attempt !== attempt || current.cut !== cut) return 409;
    const r = await db.run(
      "UPDATE series_pilots SET decision=?,cohort=? WHERE user_id=? AND series_id=? AND attempt=? AND decision='pending'",
      [approve ? 'approved' : 'rejected', approve ? hash([cohort(eps), cut]) : cohort(eps), user, series, attempt],
    );
    return r.changes === 1 ? 200 : 409;
  });
}
export class SeriesConflict extends Error {}
export async function claimSeriesSelection(
  series: string,
  user: string,
  episodes: EpisodeRow[],
  selected: EpisodeRow[],
  pilot: { attempt: string; previous: string | null } | null,
  recovering = false,
) {
  await getDbDriver().transaction(async (db) => {
    const fresh = await lockEpisodes(db, series, user);
    const state = await readPilot(series, user, fresh, db);
    if (!selected.length || cohort(fresh) !== cohort(episodes)) throw new SeriesConflict();
    if (pilot) {
      if (
        (state?.attempt ?? null) !== pilot.previous ||
        selected.length !== 1 ||
        pilotTarget(fresh, state)?.id !== selected[0].id
      )
        throw new SeriesConflict();
      await db.run(
        `INSERT INTO series_pilots (user_id,series_id,project_id,attempt,decision,cohort) VALUES (?,?,?,?,'pending',?)
    ON CONFLICT(user_id,series_id) DO UPDATE SET project_id=excluded.project_id,attempt=excluded.attempt,decision='pending',cohort=excluded.cohort`,
        [user, series, selected[0].id, pilot.attempt, cohort(fresh)],
      );
    } else if (state && state.phase !== 'approved') throw new SeriesConflict();
    if (recovering) {
      if (
        selected.length !== 1 ||
        selected[0].status !== 'failed' ||
        (await db.get(
          "SELECT id FROM pipeline_jobs WHERE project_id=? AND type='create' AND state IN ('queued','running') LIMIT 1",
          [selected[0].id],
        ))
      )
        throw new SeriesConflict();
    }
    for (const ep of selected) {
      const r = await db.run(
        "UPDATE projects SET status='active',updated_at=? WHERE id=? AND user_id=? AND series_id=? AND status=? AND status<>'active'",
        [new Date().toISOString(), ep.id, user, series, ep.status],
      );
      if (r.changes !== 1) throw new SeriesConflict();
    }
  });
}
