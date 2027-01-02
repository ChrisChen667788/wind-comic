import { createHash } from 'node:crypto';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { buildProjectInventory, inventoryAssetId, inventorySources } from '../project-inventory';
import {
  climateChanges,
  decisions,
  emptyObservation,
  parseObservation,
  type ClimateReview,
  type CutObservation,
  type ClimateSummary,
  type Observation,
} from '../climate-review';
import { listLatestStoryboards } from './asset-repo';
export class CutChanged extends Error {}
async function boardRows(id: string, db: DbExecutor) {
  const boards = await listLatestStoryboards(id, db);
  return boards.flatMap((row) =>
    !row.shot_number || row.shot_number < 1
      ? []
      : [
          {
            row,
            shot: row.shot_number,
            ref: createHash('sha256')
              .update(JSON.stringify([id, row.id, row.version, inventorySources(row)]))
              .digest('hex'),
          },
        ],
  );
}
// Read file contents outside the write transaction. The row and neighbour check
// below protects the selection if the editor changes either attachment mid-read.
async function identified(id: string, frames: Awaited<ReturnType<typeof boardRows>>, signal?: AbortSignal) {
  const { assets } = await buildProjectInventory(id, frames.map((b) => b.row), signal);
  const records = new Map(assets.map((a) => [a.asset, a.files]));
  return frames.map(({ row, shot, ref }): Omit<CutObservation, 'values'> => {
    const files = records.get(inventoryAssetId(id, row.id));
    // External references stay URL-based. Never fetch them in a review request.
    if (files?.length && files.every((f) => f.state === 'external')) return { shot, ref };
    const unavailable = !files?.length || files.some((f) => f.state !== 'ready' && f.state !== 'external');
    return {
      shot,
      ref: createHash('sha256').update(JSON.stringify([ref, files])).digest('hex'),
      ...(unavailable ? { unavailable: true } : {}),
    };
  });
}
export async function climateHistory(id: string, editable: boolean, signal?: AbortSignal): Promise<ClimateSummary> {
  const db = getDbDriver();
  const rows = await db.query<{ spec: string }>(
    'SELECT spec FROM project_climate_reviews WHERE project_id=? ORDER BY revision DESC',
    [id],
  );
  const history: ClimateReview[] = rows.map((row) => JSON.parse(row.spec));
  const latest = new Map<string, Observation>();
  for (const row of history) {
    for (const frame of [row.left, row.right])
      if (!latest.has(frame.ref)) latest.set(frame.ref, frame.values);
  }
  const boards = (await identified(id, await boardRows(id, db), signal)).map((b) => ({
    ...b,
    values: latest.get(b.ref) ?? emptyObservation(),
  }));
  return { boards, history, editable, revision: history[0]?.revision ?? 0 };
}
export async function reviewClimate(id: string, actor: string, body: unknown, signal?: AbortSignal) {
  const x = body as ClimateReview;
  if (
    !x ||
    !Number.isSafeInteger(x.revision) ||
    x.revision < 0 ||
    x.revision >= 2147483647 ||
    typeof x.decision !== 'string' ||
    !Object.prototype.hasOwnProperty.call(decisions, x.decision) ||
    typeof x.remark !== 'string'
  )
    return null;
  const left = parseObservation(x.left?.values),
    right = parseObservation(x.right?.values);
  const remark = x.remark.trim(),
    check = remark.normalize('NFKC');
  if (
    !left ||
    !right ||
    !remark ||
    remark.length > 180 ||
    check.length > 180 ||
    !/^[\p{L}\p{M}\p{N} 。，、!?！？,.:()《》“”·-]+$/u.test(check) ||
    /\d{8,}|[a-z0-9-]{28,}|[a-z\d-]+\.[a-z]{2,}\b|\b(?:sk-|ms-|ghp)[a-z0-9-]{6,}/i.test(check)
  )
    return null;
  const { missing, changed } = climateChanges(left, right);
  if (x.decision === 'matched' && (missing.length || changed.length)) return null;
  if (x.decision === 'intent' && !changed.length) return null;
  const db = getDbDriver();
  const candidates = await boardRows(id, db);
  const pos = candidates.findIndex((b) => b.shot === x.left.shot);
  if (pos < 0 || !candidates[pos + 1] || candidates[pos + 1].shot !== x.right.shot) throw new CutChanged();
  const [a, b] = await identified(id, candidates.slice(pos, pos + 2), signal);
  if (a.unavailable || b.unavailable || a.ref !== x.left.ref || b.ref !== x.right.ref) throw new CutChanged();
  return db.transaction(async (tx) => {
    const lock = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const owner = await tx.get<{ user_id: string }>('SELECT user_id FROM projects WHERE id=?' + lock, [id]);
    if (
      !owner ||
      (owner.user_id !== actor &&
        !(await tx.get(
          "SELECT id FROM project_collaborators WHERE project_id=? AND user_id=? AND role='editor'" + lock,
          [id, actor],
        )))
    )
      throw new CutChanged();
    const last = await tx.get<{ revision: number }>(
      'SELECT revision FROM project_climate_reviews WHERE project_id=? ORDER BY revision DESC LIMIT 1',
      [id],
    );
    if ((last?.revision ?? 0) !== x.revision) throw new CutChanged();
    const boards = await boardRows(id, tx);
    const i = boards.findIndex((frame) => frame.shot === a.shot);
    if (
      i < 0 ||
      boards[i].ref !== candidates[pos].ref ||
      boards[i + 1]?.shot !== b.shot ||
      boards[i + 1].ref !== candidates[pos + 1].ref
    )
      throw new CutChanged();
    const row: ClimateReview = {
      left: { ...a, values: left },
      right: { ...b, values: right },
      decision: x.decision,
      remark,
      revision: x.revision + 1,
    };
    const saved = await tx.run(
      'INSERT INTO project_climate_reviews(project_id,revision,spec) VALUES(?,?,?) ON CONFLICT DO NOTHING',
      [id, row.revision, JSON.stringify(row)],
    );
    if (saved.changes !== 1) throw new CutChanged();
    return row;
  });
}
