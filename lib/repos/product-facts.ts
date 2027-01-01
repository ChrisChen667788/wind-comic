import { nanoid } from 'nanoid';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { checkAdCompliance } from '../ad-compliance';
import { validUse, type RightsRow } from '../asset-rights';
import { brandLink, type BrandKit, type BrandSelection } from '../brand-kits';
import { factKinds, factLine, type FactView, type ProductFact, type FactSheet } from '../product-facts';
import { readBrands } from './brand-kits';

type Saved = ProductFact & { approvedBy?: string; approvedAt?: string; withdrawn?: boolean };
type SheetRow = { revision: number; entries: string };
type Context = { kit: BrandKit; assets: Map<string, RightsRow> };
const digest = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
function phrase(value: unknown, limit: number) {
  if (typeof value !== 'string') return '';
  const text = value.normalize('NFKC').trim().replace(/ +/g, ' ');
  if (
    !text ||
    text.length > limit ||
    /[\p{C}\p{Zl}\p{Zp}@<>\\]|https?:|file:|\/\/|(?:token|secret|key|password)\s*[=:]|(?:sk-|ghp_|ms-|github_pat_)[\w-]{8,}|[a-z\d_-]{32,}/iu.test(
      text,
    )
  )
    return '';
  return text;
}
function draft(
  value: Saved,
  id: string,
  kitRevision: number,
  assets: Map<string, RightsRow>,
): ProductFact | null | false {
  const text = phrase(value.text, 120),
    scope = phrase(value.scope, 64);
  if (!text || !scope || typeof value.kind !== 'string' || !Object.hasOwn(factKinds, value.kind))
    return null;
  const entry: ProductFact = { id, kind: value.kind, text, scope, kitRevision };
  if (value.proof != null) {
    const link = value.proof;
    if (!digest(link.ref) || !digest(link.fingerprint) || !Number.isSafeInteger(link.revision)) return null;
    const row = assets.get(link.ref);
    if (!row || row.fingerprint !== link.fingerprint || row.revision !== link.revision) return false;
    entry.proof = brandLink(row);
  }
  return entry;
}
function status(row: Saved, { kit, assets }: Context): FactView['status'] {
  if (row.withdrawn) return 'withdrawn';
  if (!kit.ready || kit.revision !== row.kitRevision) return 'kit';
  if (!row.proof) return 'noProof';
  const asset = assets.get(row.proof.ref);
  // A source document supports review. Its contents are never included in public copy.
  if (
    !asset ||
    asset.fingerprint !== row.proof.fingerprint ||
    asset.revision !== row.proof.revision ||
    !validUse(asset.scope) ||
    !['ok', 'limited'].includes(asset.state)
  )
    return 'stale';
  if (checkAdCompliance(factLine(row)).length) return 'blocked';
  return row.approvedBy && row.approvedAt ? 'approved' : 'pending';
}
async function load(project: string, id: string, db: DbExecutor) {
  const report = await readBrands(project, false, db);
  const kit = report.kits.find((k) => k.id === id);
  if (!kit) return null;
  const context: Context = { kit, assets: new Map(report.rights.rows.map((r) => [r.ref, r])) };
  const stored = await db.get<SheetRow>(
    'SELECT revision,entries FROM project_fact_sheets WHERE project_id=? AND kit_id=?',
    [project, id],
  );
  const rows: Saved[] = stored ? JSON.parse(stored.entries) : [];
  if (!Array.isArray(rows) || rows.length > 100) throw new Error('Invalid fact sheet');
  return { context, revision: stored?.revision ?? 0, rows };
}
export async function readFactSheet(
  project: string,
  pick: BrandSelection,
  editable: boolean,
  canApprove: boolean,
): Promise<FactSheet | null> {
  const data = await load(project, pick.id, getDbDriver());
  if (!data || data.context.kit.revision !== pick.revision) return null;
  const rows: FactView[] = data.rows.map(({ id, text, kind, scope, kitRevision, proof }, i) => {
    const saved = data.rows[i],
      state = status(saved, data.context);
    return {
      id,
      text,
      kind,
      scope,
      kitRevision,
      status: state,
      locked: !!saved.approvedBy && !saved.withdrawn,
      ...(proof && editable ? { proof } : {}),
      ...(state === 'approved' ? { approvedAt: saved.approvedAt } : {}),
    };
  });
  return {
    revision: data.revision,
    rows: editable ? rows : rows.filter((r) => r.status === 'approved'),
    editable,
    canApprove,
  };
}
export async function editFactSheet(project: string, kitId: string, actor: string, value: unknown) {
  const v = value as Saved & { revision: number; action: string };
  if (
    !v ||
    !Number.isSafeInteger(v.revision) ||
    v.revision < 0 ||
    !Number.isSafeInteger(v.kitRevision) ||
    v.kitRevision < 1 ||
    !['save', 'approve', 'withdraw', 'remove'].includes(v.action) ||
    !digest(kitId)
  )
    return 400;
  return getDbDriver().transaction(async (tx) => {
    const current = await tx.get<{ user_id: string }>('SELECT user_id FROM projects WHERE id=?', [project]);
    if (!current) return 404;
    const owner = current.user_id === actor;
    if (!owner) {
      const seat = await tx.get<{ role: string }>(
        'SELECT role FROM project_collaborators WHERE project_id=? AND user_id=?',
        [project, actor],
      );
      if (seat?.role !== 'editor' || v.action !== 'save') return 403;
    }
    const data = await load(project, kitId, tx);
    if (!data || data.revision !== v.revision || data.context.kit.revision !== v.kitRevision) return 409;
    const rows = data.rows,
      index = rows.findIndex((r) => r.id === v.id),
      prev = rows[index];
    if (!prev && (v.id !== undefined || v.action !== 'save')) return 409;
    if (v.action === 'save') {
      if (prev?.approvedBy && !prev.withdrawn && !owner) return 403;
      if (!prev && rows.length >= 100) return 413;
      const changed = draft(v, prev?.id ?? nanoid(), v.kitRevision, data.context.assets);
      if (changed === null) return 400;
      if (changed === false) return 409;
      if (prev) rows[index] = changed;
      else rows.push(changed);
    } else if (v.action === 'approve') {
      if (status(prev, data.context) !== 'pending') return 409;
      prev.approvedBy = actor;
      prev.approvedAt = new Date().toISOString();
    } else if (v.action === 'withdraw') {
      if (!prev.approvedBy || prev.withdrawn) return 409;
      prev.withdrawn = true;
    } else {
      if (prev.approvedBy && !prev.withdrawn) return 409;
      rows.splice(index, 1);
    }
    const args = [JSON.stringify(rows), project, kitId];
    const result =
      data.revision === 0
        ? await tx.run(
            'INSERT INTO project_fact_sheets(entries,project_id,kit_id,revision) VALUES(?,?,?,1) ON CONFLICT (project_id,kit_id) DO NOTHING',
            args,
          )
        : await tx.run(
            'UPDATE project_fact_sheets SET entries=?,revision=revision+1 WHERE project_id=? AND kit_id=? AND revision=?',
            [...args, data.revision],
          );
    return result.changes === 1 ? 200 : 409;
  });
}
export async function approvedDescription(project: string, pick: BrandSelection, limit: number) {
  const report = await readFactSheet(project, pick, false, false);
  if (!report) return null;
  let description = '';
  let excluded = 0;
  for (const fact of report.rows) {
    // Layer alternatives only appear after an explicit selection. Never concatenate both prices into copy.
    if (fact.kind === 'price' || fact.kind === 'caption') continue;
    const line = factLine(fact),
      next = description ? description + '\n' + line : line;
    if (next.length > limit) {
      excluded++;
      continue;
    }
    description = next;
  }
  return { description, excluded };
}
