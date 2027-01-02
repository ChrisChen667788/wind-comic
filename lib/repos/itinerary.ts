import { createHash } from 'node:crypto';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { inventoryAssetId } from '../project-inventory';
import { listLatestStoryboards } from './asset-repo';
import { locationSpec } from '../location-cards';
import { maxStops, cutaway, type Itinerary, type TripCatalog, type TripReview } from '../itinerary';
export class ItineraryConflict extends Error {}
async function catalog(id: string, db: DbExecutor): Promise<TripCatalog> {
  const locations = await db.query<{ location_id: string; revision: number; spec: string }>(
    'SELECT location_id,revision,spec FROM project_locations WHERE project_id=? ORDER BY identity_key',
    [id],
  );
  const places = locations.map((r) => {
    const spec = locationSpec(JSON.parse(r.spec));
    if (!spec) throw new ItineraryConflict();
    return { location: r.location_id, revision: r.revision, title: spec.area + ' · ' + spec.name };
  });
  const boards = (await listLatestStoryboards(id, db)).flatMap((b) =>
    b.shot_number && b.shot_number > 0 ? [{ board: inventoryAssetId(id, b.id), shot: b.shot_number }] : [],
  );
  const snapshot = createHash('sha256')
    .update(JSON.stringify([id, boards, places]))
    .digest('hex');
  return { places, boards, snapshot };
}
export async function readItinerary(id: string, editable: boolean): Promise<TripReview> {
  const db = getDbDriver();
  const saved = await db.get<{ revision: number; spec: string }>(
    'SELECT revision,spec FROM project_itineraries WHERE project_id=?',
    [id],
  );
  const draft: Itinerary = saved ? JSON.parse(saved.spec) : { stops: [], assignments: [] };
  return { ...(await catalog(id, db)), ...draft, revision: saved?.revision ?? 0, editable };
}
function plan(raw: TripReview, c: TripCatalog): Itinerary | null {
  const stops: Itinerary['stops'] = [],
    assignments: Itinerary['assignments'] = [];
  const used = new Set<string>();
  const places = new Map(c.places.map((p) => [p.location, p]));
  const remaining = new Set(c.boards.map((x) => x.board));
  if (raw.assignments.length > remaining.size || (!raw.stops.length && raw.assignments.length)) return null;
  for (const s of raw.stops) {
    if (
      !s ||
      typeof s.id !== 'string' ||
      !/^[a-zA-Z0-9-]{1,48}$/.test(s.id) ||
      s.id === cutaway ||
      used.has(s.id)
    )
      return null;
    const loc = places.get(s.location);
    if (!loc || loc.revision !== s.revision) return null;
    used.add(s.id);
    stops.push({ id: s.id, location: s.location, revision: s.revision });
  }
  for (const a of raw.assignments) {
    if (!a || !remaining.delete(a.board) || (!used.has(a.stop) && a.stop !== cutaway)) return null;
    assignments.push({ board: a.board, stop: a.stop });
  }
  return { stops, assignments };
}
export async function saveItinerary(id: string, actor: string, value: unknown) {
  const input = value as TripReview;
  if (
    !input ||
    !Array.isArray(input.stops) ||
    input.stops.length > maxStops ||
    !Array.isArray(input.assignments) ||
    typeof input.snapshot !== 'string' ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 0 ||
    input.revision >= 2147483647
  )
    return null;
  const db = getDbDriver();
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
      throw new ItineraryConflict();
    const current = await catalog(id, tx);
    if (current.snapshot !== input.snapshot) throw new ItineraryConflict();
    const draft = plan(input, current);
    if (!draft) return null;
    const spec = JSON.stringify(draft);
    const result =
      input.revision === 0
        ? await tx.run(
            'INSERT INTO project_itineraries(project_id,revision,spec) VALUES(?,1,?) ON CONFLICT DO NOTHING',
            [id, spec],
          )
        : await tx.run(
            'UPDATE project_itineraries SET revision=revision+1,spec=? WHERE project_id=? AND revision=?',
            [spec, id, input.revision],
          );
    if (result.changes !== 1) throw new ItineraryConflict();
    return { ...current, ...draft, revision: input.revision + 1, editable: true };
  });
}
