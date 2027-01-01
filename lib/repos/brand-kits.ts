import { createHash } from 'node:crypto';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { projectRights } from './asset-rights';
import {
  brandLink,
  checkBrandLink,
  type BrandLink,
  type BrandSpec,
  type BrandReport,
  type BrandSelection,
} from '../brand-kits';
import type { RightsRow } from '../asset-rights';

const hex = (s: unknown) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const label = (v: unknown) => {
  if (typeof v !== 'string') return '';
  const s = v.normalize('NFKC').trim().replace(/ +/g, ' ');
  return s.length <= 64 &&
    /^[\p{L}\p{M}\p{N} ().·&+_-]+$/u.test(s) &&
    !/(?:sk-|ghp_|ms-|github_pat_)[\w-]{8,}|[a-z\d_-]{32,}/i.test(s)
    ? s
    : '';
};
function parse(v: unknown): BrandSpec | null {
  const b = v as BrandSpec;
  const valid = (p: BrandLink) =>
    p && hex(p.ref) && hex(p.fingerprint) && Number.isSafeInteger(p.revision) && p.revision >= 0;
  if (
    !b ||
    !valid(b.mark) ||
    !valid(b.license) ||
    b.mark.ref === b.license.ref ||
    typeof b.color !== 'string' ||
    !/^#[0-9a-f]{6}$/i.test(b.color)
  )
    return null;
  const client = label(b.client),
    brand = label(b.brand),
    product = label(b.product),
    font = label(b.font);
  if (!client || !brand || !product || !font) return null;
  return {
    client,
    brand,
    product,
    font,
    color: b.color.toUpperCase(),
    mark: brandLink(b.mark),
    license: brandLink(b.license),
  };
}
function identity(project: string, spec: BrandSpec) {
  return createHash('sha256')
    .update(
      JSON.stringify(
        [project, spec.client, spec.brand, spec.product].map((v, i) => (i ? v.toLowerCase() : v)),
      ),
    )
    .digest('hex');
}
function linked(spec: BrandSpec, rows: Map<string, RightsRow>) {
  return [spec.mark, spec.license].map((p) => checkBrandLink(p, rows.get(p.ref)));
}
export async function readBrands(
  project: string,
  editable = false,
  db: DbExecutor = getDbDriver(),
): Promise<BrandReport> {
  const [rights, records] = await Promise.all([
    projectRights(project, 'commercial', editable, db),
    db.query<{ kit_id: string; revision: number; spec: string }>(
      'SELECT kit_id,revision,spec FROM project_brand_kits WHERE project_id=? ORDER BY kit_id',
      [project],
    ),
  ]);
  const byRef = new Map(rights.rows.map((r) => [r.ref, r]));
  const kits = records
    .map((record) => {
      const spec = parse(JSON.parse(record.spec));
      if (!spec || identity(project, spec) !== record.kit_id) throw new Error('Invalid brand record');
      return {
        ...spec,
        id: record.kit_id,
        revision: record.revision,
        ready: linked(spec, byRef).every((state) => state === 'ok'),
      };
    })
    .sort(
      (a, b) =>
        a.client.localeCompare(b.client) ||
        a.brand.localeCompare(b.brand) ||
        a.product.localeCompare(b.product),
    );
  return { rights, kits };
}
export async function saveBrand(project: string, value: unknown) {
  const spec = parse(value);
  if (!spec) return null;
  const { id, revision } = value as BrandSelection;
  if (!Number.isSafeInteger(revision) || revision < 0 || (revision === 0 ? id !== undefined : !hex(id)))
    return null;
  const key = identity(project, spec);
  if (revision !== 0 && key !== id) return false;
  return getDbDriver().transaction(async (tx) => {
    const rights = await projectRights(project, 'commercial', false, tx);
    const rows = new Map(rights.rows.map((r) => [r.ref, r]));
    for (const link of [spec.mark, spec.license]) {
      const row = rows.get(link.ref);
      if (!row || row.fingerprint !== link.fingerprint || row.revision !== link.revision) return false;
    }
    const args = [JSON.stringify(spec), project, key];
    const result =
      revision === 0
        ? await tx.run(
            'INSERT INTO project_brand_kits(spec,project_id,kit_id,revision) VALUES(?,?,?,1) ON CONFLICT (project_id,kit_id) DO NOTHING',
            args,
          )
        : await tx.run(
            'UPDATE project_brand_kits SET spec=?,revision=revision+1 WHERE project_id=? AND kit_id=? AND revision=?',
            [...args, revision],
          );
    return result.changes === 1 ? { id: key, revision: revision + 1 } : false;
  });
}
export async function brandEndCard(project: string, value: unknown) {
  const pick = value as BrandSelection;
  if (!pick || !hex(pick.id) || !Number.isSafeInteger(pick.revision) || pick.revision < 1) return null;
  const kit = (await readBrands(project)).kits.find(
    (k) => k.id === pick.id && k.revision === pick.revision,
  );
  return kit?.ready ? { title: kit.brand, slogan: kit.product, accentColor: kit.color } : null;
}
