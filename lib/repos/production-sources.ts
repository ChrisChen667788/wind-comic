import { createHash } from 'node:crypto';
import { getDbDriver } from '../db-driver';
import { versions, VersionChanged, InvalidTarget, DecisionDenied } from './client-versions';
import { listProjectAssets } from './asset-repo';
import { isPlaceholderAsset } from '../placeholder-provenance';
import { readLocalMedia } from '../handoff-media';
import { currentProjectAssets, latestStoryboardByShot } from '../storyboard-latest';
import { inventorySources } from '../project-inventory';
import { projectAttachment } from './asset-rights';
import {
  productionMethods,
  completeSources,
  maxProductionEntries,
  type ProductionEntry,
  type ProductionReport,
} from '../production-sources';

type Saved = { stamp: string; approved: boolean; entries: ProductionEntry[] };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const visual = new Set(['prop', 'character', 'scene', 'storyboard', 'storyboard-sketch', 'video', 'cover']);
async function state(id: string, kitId: string, owner: boolean, signal?: AbortSignal) {
  const {
    kit,
    report: { film, pending },
    rights,
  } = await versions(id, kitId, owner, signal);
  if (!film) throw new VersionChanged();
  const db = getDbDriver();
  const row = await db.get<{ revision: number; entries: string }>(
    'SELECT revision,entries FROM project_production_sources WHERE project_id=? AND kit_id=?',
    [id, kitId],
  );
  const saved: Saved | undefined = row ? JSON.parse(row.entries) : undefined;
  const lookup = new Map(rights.rows.map((item) => [item.ref, item]));
  const snapshot = await listProjectAssets(id);
  const assets = currentProjectAssets(snapshot);
  const boards = latestStoryboardByShot(snapshot)
    .filter((r) => r.shot_number && r.shot_number > 0)
    .map((r) => [r.shot_number!, hash([r.id, r.version, r.data, r.media_urls, r.persistent_url])] as const)
    .sort((a, b) => a[0] - b[0]);
  if (boards.length > maxProductionEntries || new Set(boards.map((b) => b[0])).size !== boards.length)
    throw new InvalidTarget();
  const sources: ProductionReport['sources'] = [];
  let total = 0;
  for (const r of assets) {
    if (!visual.has(r.type) || isPlaceholderAsset(r)) continue;
    for (const [i, url] of inventorySources(r).entries()) {
      if (!url?.startsWith('/api/serve-file?')) continue;
      const key = projectAttachment(id, r.id, i, url, r.version);
      const right = lookup.get(key.ref);
      if (
        !right ||
        right.fingerprint !== key.fingerprint ||
        right.state !== 'ok' ||
        right.scope !== 'commercial'
      )
        continue;
      const media = await readLocalMedia(url, signal);
      if (media.state !== 'ready') continue;
      total += media.bytes.length;
      if (total > 1024 ** 3 || sources.length >= maxProductionEntries) throw new InvalidTarget();
      // A scoped lookup code reveals neither the asset ID nor the location or external content hash.
      const code = hash([
        id,
        kitId,
        kit.revision,
        key.ref,
        key.fingerprint,
        right.revision,
        createHash('sha256').update(media.bytes).digest('hex'),
      ]).slice(0, 24);
      sources.push({ code, name: right.name, kind: right.kind, slot: right.slot, shot: right.shot });
    }
  }
  sources.sort((a, b) => a.code.localeCompare(b.code));
  const stamp = hash([id, kitId, kit.revision, film.stamp, boards, sources.map((s) => s.code)]);
  const stale = !!saved && stamp !== saved.stamp;
  const report: ProductionReport = {
    kitId,
    kitRevision: kit.revision,
    revision: row?.revision ?? 0,
    stamp,
    canDecide: owner,
    pending,
    boards: boards.map((b) => b[0]),
    sources,
    entries: saved?.entries ?? [],
    stale,
    approved: !!saved?.approved && !stale && pending === 0,
  };
  return { report, digest: film.digest };
}
export async function productionSources(id: string, kitId: string, owner: boolean, signal?: AbortSignal) {
  return (await state(id, kitId, owner, signal)).report;
}
function sanitize(value: unknown, report: ProductionReport): ProductionEntry[] {
  if (!Array.isArray(value) || value.length > maxProductionEntries) throw new InvalidTarget();
  const seen = new Set<string>();
  return value
    .map((v) => {
      if (
        !v ||
        !report.boards.includes(v.shot) ||
        typeof v.method !== 'string' ||
        !Object.hasOwn(productionMethods, v.method) ||
        !report.sources.some((s) => s.code === v.code)
      )
        throw new InvalidTarget();
      const entry = { shot: v.shot, method: v.method, code: v.code };
      const key = JSON.stringify(entry);
      if (seen.has(key)) throw new InvalidTarget();
      seen.add(key);
      return entry;
    })
    .sort((a, b) => a.shot - b.shot);
}
export async function editProduction(
  id: string,
  kitId: string,
  owner: boolean,
  payload: unknown,
  signal?: AbortSignal,
  authorized?: () => Promise<boolean>,
) {
  const b = payload as {
    action: string;
    kitId: string;
    revision: number;
    stamp: string;
    entries?: unknown;
    attest?: boolean;
  };
  if (
    !b ||
    !['save', 'approve', 'withdraw', 'export'].includes(b.action) ||
    (b.action !== 'save' && b.entries !== undefined)
  )
    throw new InvalidTarget();
  if (b.action === 'approve' && b.attest !== true) throw new InvalidTarget();
  if (!owner && b.action !== 'export') throw new DecisionDenied();
  const { report, digest } = await state(id, kitId, owner, signal);
  const { revision, stamp } = report;
  if (b.kitId !== kitId || revision !== b.revision || stamp !== b.stamp) throw new VersionChanged();
  if (authorized && !(await authorized())) throw new DecisionDenied();
  const db = getDbDriver();
  if ((report.stale && b.action !== 'save') || (report.approved && b.action === 'save'))
    throw new VersionChanged();
  const entries = sanitize(b.action === 'save' ? b.entries : report.entries, report);
  if (b.action === 'export') {
    if (!report.approved || !completeSources(report, entries)) throw new VersionChanged();
    const fresh = await db.get<{ revision: number }>(
      'SELECT revision FROM project_production_sources WHERE project_id=? AND kit_id=?',
      [id, kitId],
    );
    if (fresh?.revision !== revision) throw new VersionChanged();
    return {
      card: {
        format: 'wind-comic.production-sources/1',
        filmSha256: digest,
        revision,
        shots: report.boards.map((shot) => ({
          shot,
          sources: entries
            .filter((e) => e.shot === shot)
            .map((e) => ({ method: productionMethods[e.method], reference: e.code })),
        })),
      },
    };
  }
  if (b.action === 'approve' && (report.approved || !completeSources(report, entries)))
    throw new VersionChanged();
  if (b.action === 'withdraw' && !report.approved) throw new VersionChanged();
  const saved: Saved = { entries, stamp, approved: b.action === 'approve' };
  const args = [JSON.stringify(saved), id, kitId];
  const updated =
    revision === 0
      ? await db.run(
          'INSERT INTO project_production_sources(entries,project_id,kit_id,revision) VALUES(?,?,?,1) ON CONFLICT (project_id,kit_id) DO NOTHING',
          args,
        )
      : await db.run(
          'UPDATE project_production_sources SET entries=?,revision=revision+1 WHERE project_id=? AND kit_id=? AND revision=?',
          [...args, revision],
        );
  if (updated.changes !== 1) throw new VersionChanged();
  return { revision: revision + 1 };
}
