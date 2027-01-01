import { createHash } from 'node:crypto';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { currentProjectAssets } from '../storyboard-latest';
import { inventorySources, InventoryTooLarge } from '../project-inventory';
import { maxManifestRows, publicAssetKind } from '../portable-manifest';
import { listProjectAssets } from './asset-repo';
import {
  rightsState,
  validExpiry,
  validUse,
  type RightsUse,
  type RightsRow,
  type RightsReport,
} from '../asset-rights';

type Saved = {
  ref: string;
  fingerprint: string;
  revision: number;
  source: string;
  scope: RightsUse;
  expires: string;
};
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function attachment(project: string, origin: string, id: string, slot: number, media: string) {
  return { ref: digest([project, origin, id, slot]), fingerprint: digest([origin, id, slot, media]) };
}
// Bind an export to the exact attachment slot and version reviewed by the project owner.
export const projectAttachment = (project: string, id: string, slot: number, src: string, version: number) =>
  attachment(project, 'project', id, slot, digest([src, version]));
function parseList(s: string | null) {
  try {
    const v = JSON.parse(s || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function label(s: unknown) {
  return typeof s === 'string' &&
    s.trim() &&
    s.length <= 120 &&
    !/[\\/\r\n@]|(?:https?|file):|(?:token|key|password|secret)\s*[=:]|\b(?:sk-|ghp_|ms-)[\w-]{8,}/i.test(s)
    ? s.trim()
    : '';
}
async function linked(project: string, tx: DbExecutor) {
  const result: {
    ref: string;
    fingerprint: string;
    name: string;
    kind: string;
    shot?: number;
    slot: number;
  }[] = [];
  function add(
    id: string,
    slot: number,
    kind: string,
    name: string,
    media: string,
    origin: string,
    shot?: number,
  ) {
    if (result.length >= maxManifestRows) throw new InventoryTooLarge();
    result.push({
      ...attachment(project, origin, id, slot, media),
      name: label(name) || '未命名素材',
      kind,
      shot,
      slot: slot + 1,
    });
  }
  for (const row of currentProjectAssets(await listProjectAssets(project, tx))) {
    for (const [i, src] of inventorySources(row).entries()) {
      if (src)
        add(
          row.id,
          i,
          publicAssetKind(row.type),
          row.name,
          digest([src, row.version]),
          'project',
          row.shot_number ?? undefined,
        );
    }
  }
  const info = await tx.get<{ user_id: string; global_asset_ids: string }>(
    'SELECT user_id,global_asset_ids FROM projects WHERE id=?',
    [project],
  );
  if (!info) return [];
  const ids = new Set(parseList(info.global_asset_ids));
  const shared = await tx.query<{
    id: string;
    name: string;
    type: string;
    thumbnail: string;
    referenced_by_projects: string;
    metadata: string;
  }>(
    "SELECT id,name,type,thumbnail,referenced_by_projects,metadata FROM global_assets WHERE user_id=? AND type<>'template'",
    [info.user_id],
  );
  for (const row of shared) {
    if (ids.has(row.id) || parseList(row.referenced_by_projects).includes(project))
      add(row.id, 0, 'library', row.name, digest([row.thumbnail, row.metadata]), 'library');
  }
  return result.sort(
    (a, b) => (a.shot ?? 0) - (b.shot ?? 0) || a.kind.localeCompare(b.kind) || a.ref.localeCompare(b.ref),
  );
}
const readFields = 'ref,fingerprint,revision,source,usage_scope AS scope,expires';
export async function projectRights(
  project: string,
  purpose: RightsUse,
  editable = false,
  db: DbExecutor = getDbDriver(),
): Promise<RightsReport> {
  const today = new Date().toISOString().slice(0, 10);
  const stored = await db.query<Saved>(
    'SELECT ' + readFields + ' FROM project_asset_rights WHERE project_id=?',
    [project],
  );
  const byRef = new Map(stored.map((r) => [r.ref, r]));
  const rows: RightsRow[] = (await linked(project, db)).map((entry) => {
    const current = byRef.get(entry.ref);
    return {
      ...entry,
      revision: current?.revision ?? 0,
      state: rightsState(today, purpose, entry.fingerprint, current),
      ...(current
        ? { scope: current.scope, expires: current.expires, ...(editable ? { source: current.source } : {}) }
        : {}),
    };
  });
  return { purpose, today, editable, rows, pending: rows.filter((r) => r.state !== 'ok').length };
}
export async function setRights(project: string, input: unknown) {
  const b = input as Saved;
  if (
    !b ||
    typeof b.ref !== 'string' ||
    typeof b.fingerprint !== 'string' ||
    !Number.isSafeInteger(b.revision) ||
    b.revision < 0 ||
    !label(b.source) ||
    !validUse(b.scope) ||
    !validExpiry(b.expires)
  )
    return 400;
  return getDbDriver().transaction(async (tx) => {
    const row = (await linked(project, tx)).find((r) => r.ref === b.ref);
    if (!row || row.fingerprint !== b.fingerprint) return 409;
    const values = [row.fingerprint, label(b.source), b.scope, b.expires, project, row.ref];
    const result =
      b.revision === 0
        ? await tx.run(
            'INSERT INTO project_asset_rights (fingerprint,source,usage_scope,expires,project_id,ref,revision) VALUES (?,?,?,?,?,?,1) ON CONFLICT (project_id,ref) DO NOTHING',
            values,
          )
        : await tx.run(
            'UPDATE project_asset_rights SET fingerprint=?,source=?,usage_scope=?,expires=?,revision=revision+1 WHERE project_id=? AND ref=? AND revision=?',
            [...values, b.revision],
          );
    return result.changes === 1 ? 200 : 409;
  });
}
