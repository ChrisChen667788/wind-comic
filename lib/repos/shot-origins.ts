import { createHash } from 'node:crypto';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { buildProjectInventory, inventoryAssetId, inventorySources } from '../project-inventory';
import { isPlaceholderAsset } from '../placeholder-provenance';
import { latestStoryboardByShot } from '../storyboard-latest';
import { isOrigin, type Origin, type ShotOrigin, type ShotOrigins } from '../shot-origins';
import { listProjectAssets, type AssetRow } from './asset-repo';

type Stored = { digest: string; classification: string; revision: number };
type Project = { user_id: string; series_id: string | null };

export class OriginConflict extends Error {}
const hash = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export const originAnchor = (row: AssetRow, slot: number, url: string | null) =>
  hash(row.project_id, row.id, row.version, row.type, slot, url);
export async function shotOriginInputs(id: string, db: DbExecutor) {
  const all = await listProjectAssets(id, db);
  // Pick the current board first. A placeholder must not resurrect its predecessor.
  return [...latestStoryboardByShot(all), ...all.filter((a) => a.type === 'video')].filter(
    (a) => !isPlaceholderAsset(a),
  );
}
function readClass(row: Stored): Origin {
  if (!isOrigin(row.classification)) throw new Error('Invalid classification');
  return row.classification;
}
export async function shotOrigins(
  id: string,
  actor: string,
  editable: boolean,
  signal?: AbortSignal,
): Promise<ShotOrigins> {
  const db = getDbDriver();
  const rows = await shotOriginInputs(id, db);
  const byId = new Map(rows.map((a) => [inventoryAssetId(id, a.id), a]));
  const { assets } = await buildProjectInventory(id, rows, signal);
  const current = new Map(
    (
      await db.query<Stored>(
        'SELECT digest,classification,revision FROM project_shot_origins WHERE project_id=?',
        [id],
      )
    ).map((r) => [r.digest, r]),
  );
  const suggestions = new Map<string, Set<Origin>>();
  // No lookups for collaborators, projects without a series or another owner's work.
  const related = await db.query<Stored>(
    `SELECT DISTINCT o.digest,o.classification FROM project_shot_origins o
 INNER JOIN projects p ON p.id=o.project_id
 INNER JOIN projects me ON me.series_id=p.series_id AND me.user_id=p.user_id
 WHERE me.id=? AND me.user_id=? AND me.series_id<>'' AND p.id<>me.id AND o.classification<>'pending'`,
    [id, actor],
  );
  for (const r of related) {
    const labels = suggestions.get(r.digest) ?? new Set<Origin>();
    labels.add(readClass(r));
    suggestions.set(r.digest, labels);
  }
  const entries: ShotOrigin[] = [];
  for (const a of assets) {
    if (!a.shot || (a.kind !== 'storyboard' && a.kind !== 'video')) continue;
    const row = byId.get(a.asset)!;
    const urls = inventorySources(row);
    for (const [i, file] of a.files.entries()) {
      const digest = file.state === 'ready' && file.bytes > 0 ? file.sha256 : null;
      const saved = digest ? current.get(digest) : undefined;
      entries.push({
        ref: originAnchor(row, i, urls[i]),
        source: digest ? hash(id, digest) : null,
        shot: a.shot,
        kind: a.kind,
        slot: i + 1,
        version: row.version,
        origin: saved ? readClass(saved) : 'pending',
        revision: saved?.revision ?? 0,
        related: digest ? Array.from(suggestions.get(digest) ?? []).sort() : [],
      });
    }
  }
  entries.sort((a, b) => a.shot - b.shot || a.kind.localeCompare(b.kind) || b.version - a.version);
  return { entries, editable };
}
function selected(rows: AssetRow[], ref: string) {
  for (const a of rows) {
    if (!a.shot_number || a.shot_number < 1) continue;
    for (const [slot, url] of inventorySources(a).entries())
      if (originAnchor(a, slot, url) === ref) return { asset: a, slot };
  }
  throw new OriginConflict();
}
async function resolve(id: string, ref: string, source: string, signal?: AbortSignal): Promise<string> {
  const { asset, slot } = selected(await shotOriginInputs(id, getDbDriver()), ref);
  const { assets } = await buildProjectInventory(id, [asset], signal);
  const f = assets[0]?.files[slot];
  if (f?.state !== 'ready' || !f.bytes || hash(id, f.sha256) !== source) throw new OriginConflict();
  return f.sha256;
}
export async function setShotOrigin(id: string, actor: string, body: unknown, signal?: AbortSignal) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { ref, source, origin, revision } = body as Record<string, unknown>;
  if (
    typeof ref !== 'string' ||
    typeof source !== 'string' ||
    !/^[a-f0-9]{64}$/.test(ref) ||
    !/^[a-f0-9]{64}$/.test(source) ||
    !isOrigin(origin) ||
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    revision >= 2147483647
  )
    return null;
  const digest = await resolve(id, ref, source, signal);
  const db = getDbDriver();
  return db.transaction(async (tx) => {
    const lock = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const project = await tx.get<Project>('SELECT user_id,series_id FROM projects WHERE id=?' + lock, [id]);
    if (
      !project ||
      (project.user_id !== actor &&
        !(await tx.get(
          "SELECT id FROM project_collaborators WHERE project_id=? AND user_id=? AND role='editor'" + lock,
          [id, actor],
        )))
    )
      throw new OriginConflict();
    selected(await shotOriginInputs(id, tx), ref);
    signal?.throwIfAborted();
    const saved =
      revision === 0
        ? await tx.run(
            'INSERT INTO project_shot_origins(project_id,digest,classification,revision) VALUES(?,?,?,1) ON CONFLICT DO NOTHING',
            [id, digest, origin],
          )
        : await tx.run(
            'UPDATE project_shot_origins SET classification=?,revision=revision+1 WHERE project_id=? AND digest=? AND revision=?',
            [origin, id, digest, revision],
          );
    if (saved.changes !== 1) throw new OriginConflict();
    return { source, origin, revision: revision + 1 };
  });
}
