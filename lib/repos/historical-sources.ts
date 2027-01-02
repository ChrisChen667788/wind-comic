import { createHash, randomUUID } from 'node:crypto';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { locationText } from '../location-cards';
import { pickScriptAsset } from '../script-asset';
import type { Citation, EvidenceIndex, EvidenceTarget } from '../historical-sources';
import { listAssetsByType } from './asset-repo';
import { readLocations } from './location-cards';
import type { ShotOrigins } from '../shot-origins';
import { shotOrigins } from './shot-origins';

export class CitationChanged extends Error {}
const hash = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
async function lines(id: string, db: DbExecutor) {
  const primary = pickScriptAsset(await listAssetsByType(id, 'script', db)).row;
  const stored =
    primary?.data ||
    (await db.get<{ script_data: string }>('SELECT script_data FROM projects WHERE id=?', [id]))?.script_data;
  const result: EvidenceTarget[] = [];
  if (!stored) return result;
  let shots;
  try {
    shots = JSON.parse(stored)?.shots;
  } catch {
    return result;
  }
  if (!Array.isArray(shots)) return result;
  const count = new Map<number, number>();
  for (const s of shots) if (s) count.set(s.shotNumber, (count.get(s.shotNumber) ?? 0) + 1);
  for (const s of shots) {
    const shot = s?.shotNumber;
    if (
      !Number.isSafeInteger(shot) ||
      shot <= 0 ||
      count.get(shot) !== 1 ||
      typeof s.narration !== 'string' ||
      !s.narration.trim()
    )
      continue;
    const value = s.narration.trim();
    result.push({
      kind: 'line',
      shot,
      label: '镜头 ' + shot + ' · 旁白 ' + value.slice(0, 96),
      binding: hash(id, 'line', shot, value),
    });
  }
  return result;
}
async function targets(id: string, actor: string, signal?: AbortSignal, inventory?: ShotOrigins) {
  const result = await lines(id, getDbDriver());
  const { entries } = inventory ?? (await shotOrigins(id, actor, false, signal));
  for (const e of entries) {
    if (!e.source || e.origin !== 'restored') continue;
    result.push({
      kind: 'reconstruction',
      shot: e.shot,
      label:
        '镜头 ' +
        e.shot +
        ' · 复原' +
        (e.kind === 'video' ? '视频' : '分镜') +
        ' v' +
        e.version +
        ' · 素材 ' +
        e.slot,
      binding: hash(id, 'restored', e.shot, e.ref, e.source, e.revision),
    });
  }
  return result.sort((a, b) => a.shot - b.shot);
}
type Row = { citation_id: string; revision: number; spec: string };
const fromRow = (r: Row): Citation => ({ ...JSON.parse(r.spec), id: r.citation_id, revision: r.revision });
export async function historicalIndex(
  id: string,
  actor: string,
  editable: boolean,
  signal?: AbortSignal,
  inventory?: ShotOrigins,
): Promise<EvidenceIndex> {
  const db = getDbDriver();
  const owner = await db.get<{ user_id: string }>('SELECT user_id FROM projects WHERE id=?', [id]);
  const { cards } = await readLocations(id, false);
  const places = cards.map((c) => ({ location: c.id, revision: c.revision, title: c.area + ' · ' + c.name }));
  const items = await db.query<Row>(
    'SELECT citation_id,revision,spec FROM project_citations WHERE project_id=? ORDER BY citation_id',
    [id],
  );
  return {
    places,
    targets: await targets(id, actor, signal, inventory),
    citations: items.map(fromRow).sort((a, b) => a.shot - b.shot || a.era.localeCompare(b.era)),
    editable,
    canVerify: owner?.user_id === actor,
  };
}
function title(v: unknown) {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  if (
    !s ||
    s.length > 140 ||
    !/^[\p{L}\p{M}\p{N} 。，、,:.()《》“”·-]+$/u.test(s.normalize('NFKC')) ||
    /\d{8,}|[a-z0-9-]{28,}|[a-z\d-]+\.[a-z]{2,}\b|\b(?:sk-|ms-|ghp)[a-z0-9-]{6,}/i.test(s.normalize('NFKC'))
  )
    return '';
  return s;
}
export async function updateCitation(id: string, actor: string, body: unknown, signal?: AbortSignal) {
  const x = body as Citation;
  const era = locationText(x?.era),
    locator = title(x?.locator),
    source = title(x?.source);
  if (
    !era ||
    !locator ||
    !source ||
    typeof x.location !== 'string' ||
    typeof x.target !== 'string' ||
    !Number.isSafeInteger(x.placeRevision) ||
    x.placeRevision < 1 ||
    !Number.isSafeInteger(x.revision) ||
    x.revision < 0 ||
    x.revision >= 2147483647 ||
    typeof x.verified !== 'boolean' ||
    (x.revision > 0 ? typeof x.id !== 'string' || !/^[a-f0-9-]{36}$/.test(x.id) : x.id !== undefined)
  )
    return null;
  const target = (await targets(id, actor, signal)).find((t) => t.binding === x.target);
  if (!target) throw new CitationChanged();
  const db = getDbDriver();
  return db.transaction(async (tx) => {
    const lock = db.dialect === 'postgres' ? ' FOR UPDATE' : '';
    const owner = await tx.get<{ user_id: string }>('SELECT user_id FROM projects WHERE id=?' + lock, [id]);
    if (
      !owner ||
      (owner.user_id !== actor &&
        (x.verified ||
          !(await tx.get(
            "SELECT id FROM project_collaborators WHERE project_id=? AND user_id=? AND role='editor'" + lock,
            [id, actor],
          ))))
    )
      throw new CitationChanged();
    if (
      !(await tx.get(
        'SELECT location_id FROM project_locations WHERE project_id=? AND location_id=? AND revision=?' +
          lock,
        [id, x.location, x.placeRevision],
      ))
    )
      throw new CitationChanged();
    if (target.kind === 'line' && !(await lines(id, tx)).some((r) => r.binding === target.binding))
      throw new CitationChanged();
    const key = x.id ?? randomUUID();
    const fields = {
      era,
      locator,
      source,
      verified: x.verified,
      location: x.location,
      placeRevision: x.placeRevision,
      shot: target.shot,
      kind: target.kind,
      target: target.binding,
    };
    const spec = JSON.stringify(fields);
    signal?.throwIfAborted();
    const saved =
      x.revision === 0
        ? await tx.run(
            'INSERT INTO project_citations(project_id,citation_id,revision,spec) VALUES(?,?,1,?) ON CONFLICT DO NOTHING',
            [id, key, spec],
          )
        : await tx.run(
            'UPDATE project_citations SET revision=revision+1,spec=? WHERE project_id=? AND citation_id=? AND revision=?',
            [spec, id, key, x.revision],
          );
    if (saved.changes !== 1) throw new CitationChanged();
    return { ...fields, id: key, revision: x.revision + 1 };
  });
}
