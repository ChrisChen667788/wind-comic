import { randomUUID } from 'node:crypto';
import { getDbDriver, type DbExecutor } from '../db-driver';
import type { Decision, ReviewTracks, Track } from '../review-tracks';
import { tracks } from '../review-tracks';

type Row = {
  status: string;
  submitted_at: string;
  submitted_by_user_id: string;
  tracks_round: string | null;
  track_art: string | null;
  track_sound: string | null;
  track_direction: string | null;
};
function decision(value: string | null): Decision {
  const pending: Decision = { revision: 0, status: 'pending', note: '' };
  if (!value) return pending;
  try {
    const x = JSON.parse(value);
    if (
      !Number.isSafeInteger(x.revision) ||
      x.revision < 1 ||
      !['approved', 'changes'].includes(x.status) ||
      typeof x.note !== 'string'
    )
      return pending;
    return { revision: x.revision, status: x.status, note: x.note, at: x.at };
  } catch {
    return pending;
  }
}
export async function reviewTracks(
  db: DbExecutor,
  project: string,
  actor: string,
  owner: boolean,
): Promise<ReviewTracks | null> {
  const row = await db.get<Row>(
    'SELECT status,submitted_at,submitted_by_user_id,tracks_round,track_art,track_sound,track_direction FROM project_review_status WHERE project_id=?',
    [project],
  );
  if (row?.status !== 'in_review') return null;
  return {
    round: row.tracks_round,
    submittedAt: row.submitted_at,
    mayEnable: owner && !row.tracks_round,
    mayReview: !!actor && actor !== row.submitted_by_user_id && !!row.tracks_round,
    decisions: {
      art: decision(row.track_art),
      sound: decision(row.track_sound),
      direction: decision(row.track_direction),
    },
  };
}
export async function changeTrack(project: string, actor: string, body: unknown) {
  const b = body as Partial<{
    action: string;
    track: Track;
    revision: number;
    status: string;
    note: string;
    round: string;
    submittedAt: string;
  }>;
  if (typeof b?.submittedAt !== 'string') return 400;
  const db = getDbDriver();
  // Approval reads all three tracks inside a transaction. On SQLite, a bare write on
  // the same connection can join that transaction between its check and its commit.
  // Queue the write behind it. PostgreSQL already serializes updates on this row.
  const write = (sql: string, params: unknown[]) =>
    db.dialect === 'sqlite' ? db.transaction((tx) => tx.run(sql, params)) : db.run(sql, params);
  if (b.action === 'enable') {
    const changed = await write(
      `UPDATE project_review_status SET tracks_round=? WHERE project_id=? AND status='in_review' AND submitted_at=? AND tracks_round IS NULL AND EXISTS (SELECT 1 FROM projects WHERE id=? AND user_id=?)`,
      [randomUUID(), project, b.submittedAt, project, actor],
    );
    return changed.changes === 1 ? 200 : 409;
  }
  const k = b.track;
  if (
    b.action !== 'decide' ||
    !k ||
    !tracks.includes(k) ||
    !Number.isSafeInteger(b.revision) ||
    typeof b.round !== 'string' ||
    (b.status !== 'approved' && b.status !== 'changes') ||
    typeof b.note !== 'string' ||
    b.note.length > 500 ||
    (b.status === 'changes' && !b.note.trim())
  )
    return 400;
  const column = ({ art: 'track_art', sound: 'track_sound', direction: 'track_direction' } as const)[k];
  const row = await db.get<Row>(
    'SELECT status,submitted_at,submitted_by_user_id,tracks_round,track_art,track_sound,track_direction FROM project_review_status WHERE project_id=?',
    [project],
  );
  if (
    !row ||
    row.status !== 'in_review' ||
    row.tracks_round !== b.round ||
    row.submitted_at !== b.submittedAt
  )
    return 409;
  if (row.submitted_by_user_id === actor) return 403;
  const original = row[column],
    previous = decision(original);
  if (previous.revision !== b.revision) return 409;
  const value = JSON.stringify({
    revision: previous.revision + 1,
    status: b.status,
    note: b.note.trim(),
    at: new Date().toISOString(),
    actor,
  });
  const result = await write(
    `UPDATE project_review_status SET ${column}=? WHERE project_id=? AND status='in_review' AND tracks_round=? AND submitted_at=? AND submitted_by_user_id<>? AND ${column} ${original === null ? 'IS NULL' : '= ?'}`,
    [value, project, b.round, b.submittedAt, actor, ...(original === null ? [] : [original])],
  );
  return result.changes === 1 ? 200 : 409;
}
