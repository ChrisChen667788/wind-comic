import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { isPlaceholderAsset } from '../placeholder-provenance';
import { getDbDriver } from '../db-driver';
import { listAssetsByType, listLatestStoryboards, type AssetRow } from './asset-repo';
import { inventorySources } from '../project-inventory';
import { projectAttachment } from './asset-rights';
import { readBrands } from './brand-kits';
import { brandLink, type BrandLink } from '../brand-kits';
import {
  angles,
  isAngle,
  type Angle,
  type ViewReport,
  type BoardRef,
  type PhotoOption,
} from '../product-views';
import type { ProductSource } from '../product-protection';
import { loadOriginal, ProductSourceChanged, InvalidProductImage } from './product-protection';

type Assignment = BoardRef & { angle: Angle };
type Sheet = { kitRevision: number; views: Partial<Record<Angle, ProductSource>>; shots: Assignment[] };
type Input = {
  action: string;
  kitId: string;
  kitRevision: number;
  revision: number;
  asset?: BrandLink;
  digest?: string;
  angle: Angle;
  board?: BoardRef;
  attest?: boolean;
};
export class PhotoForbidden extends Error {}
export class MissingPhoto extends Error {}
const stamp = (a: AssetRow) =>
  createHash('sha256')
    .update(JSON.stringify([a.id, a.version, a.shot_number, a.data, a.media_urls, a.persistent_url]))
    .digest('hex');
const matches = (a: BrandLink, b: BrandLink) =>
  a.ref === b.ref && a.revision === b.revision && a.fingerprint === b.fingerprint;
function isPhoto(item: AssetRow) {
  if (isPlaceholderAsset(item)) return false;
  try {
    return JSON.parse(item.data)?.productImage === 'photo';
  } catch {
    return false;
  }
}
async function snapshot(id: string, kit: string) {
  const { rights, kits } = await readBrands(id);
  const brand = kits.find((k) => k.id === kit && k.ready);
  if (!brand) throw new ProductSourceChanged();
  const row = await getDbDriver().get<{ spec: string; revision: number }>(
    "SELECT spec,revision FROM project_product_views WHERE project_id=? AND kit_id=? AND slot='angles'",
    [id, kit],
  );
  const previous: Sheet | undefined = row ? JSON.parse(row.spec) : undefined;
  const sheet: Sheet =
    previous?.kitRevision === brand.revision
      ? previous
      : { kitRevision: brand.revision, views: {}, shots: [] };
  const photos: PhotoOption[] = [];
  for (const item of (await listAssetsByType(id, 'prop')).filter(isPhoto)) {
    const url = inventorySources(item)[0];
    if (!url) continue;
    const key = projectAttachment(id, item.id, 0, url, item.version);
    const r = rights.rows.find(
      (r) => r.kind === 'prop' && r.ref === key.ref && r.fingerprint === key.fingerprint && r.state === 'ok',
    );
    if (r) photos.push({ ...brandLink(r), name: r.name });
  }
  const boards: BoardRef[] = [];
  for (const board of await listLatestStoryboards(id)) {
    if (board.shot_number && board.shot_number > 0)
      boards.push({ shot: board.shot_number, stamp: stamp(board) });
  }
  return { photos, boards: boards.sort((a, b) => a.shot - b.shot), sheet, revision: row?.revision ?? 0 };
}
type State = Awaited<ReturnType<typeof snapshot>>;
async function verified(id: string, kit: string, state: State, angle: Angle, signal?: AbortSignal) {
  const v = state.sheet.views[angle];
  if (!v) throw new MissingPhoto();
  if (
    v.kitId !== kit ||
    v.kitRevision !== state.sheet.kitRevision ||
    !state.photos.some((a) => matches(a, v.asset))
  )
    throw new ProductSourceChanged();
  const data = await loadOriginal(id, kit, v.kitRevision, v.asset, signal);
  if (data.src.digest !== v.digest) throw new ProductSourceChanged();
  return data;
}
export async function readViews(
  id: string,
  kit: string,
  canApprove: boolean,
  signal?: AbortSignal,
): Promise<ViewReport> {
  const state = await snapshot(id, kit);
  const { sheet, revision, photos } = state,
    views: ViewReport['views'] = {};
  for (const k of angles) {
    const src = sheet.views[k];
    if (!src) continue;
    let current = false;
    try {
      await verified(id, kit, state, k, signal);
      current = true;
    } catch (e) {
      if (!(e instanceof ProductSourceChanged || e instanceof InvalidProductImage)) throw e;
    }
    views[k] = { ...src, current };
  }
  const boards = state.boards.map((b) => {
    const link = sheet.shots.find((s) => s.shot === b.shot);
    if (!link) return b;
    return link.stamp === b.stamp && views[link.angle]?.current
      ? { ...b, angle: link.angle }
      : { ...b, expired: true };
  });
  return { revision, kitRevision: sheet.kitRevision, photos, boards, views, canApprove };
}
async function persist(id: string, kit: string, state: State) {
  const { sheet, revision } = state;
  const args = [JSON.stringify(sheet), id, kit];
  const db = getDbDriver();
  const changed =
    revision === 0
      ? await db.run(
          "INSERT INTO project_product_views(spec,project_id,kit_id,slot,revision) VALUES(?,?,?,'angles',1) ON CONFLICT(project_id,kit_id,slot) DO NOTHING",
          args,
        )
      : await db.run(
          "UPDATE project_product_views SET spec=?,revision=revision+1 WHERE project_id=? AND kit_id=? AND slot='angles' AND revision=?",
          [...args, revision],
        );
  if (changed.changes !== 1) throw new ProductSourceChanged();
  return { revision: revision + 1 };
}
export async function operateView(
  id: string,
  kit: string,
  input: unknown,
  canApprove: boolean,
  signal?: AbortSignal,
) {
  const v = input as Input;
  if (
    !v ||
    !isAngle(v.angle) ||
    !['preview', 'approve', 'remove', 'assign', 'clear', 'download', 'inspect'].includes(v.action)
  )
    throw new InvalidProductImage();
  if (['preview', 'approve', 'remove'].includes(v.action) && !canApprove) throw new PhotoForbidden();
  const state = await snapshot(id, kit);
  const { sheet, revision } = state;
  if (v.kitId !== kit || v.kitRevision !== sheet.kitRevision || revision !== v.revision)
    throw new ProductSourceChanged();
  const angle = v.angle;
  if (v.action === 'inspect') {
    const { src, data } = await verified(id, kit, state, angle, signal);
    return image(src, data);
  }
  if (v.action === 'approve' || v.action === 'preview') {
    const asset = v.asset;
    if (!asset || !state.photos.some((p) => matches(p, asset))) throw new ProductSourceChanged();
    const { src, data } = await loadOriginal(id, kit, sheet.kitRevision, asset, signal);
    if (v.action === 'preview') return image(src, data);
    if (v.attest !== true || v.digest !== src.digest) throw new ProductSourceChanged();
    if (angles.some((k) => k !== angle && sheet.views[k]?.digest === src.digest))
      throw new InvalidProductImage();
    const existing = sheet.views[angle];
    if (existing && matches(existing.asset, src.asset) && existing.digest === src.digest) return { revision };
    sheet.views[angle] = src;
    sheet.shots = sheet.shots.filter((a) => a.angle !== angle);
  } else if (v.action === 'remove') {
    if (!sheet.views[angle]) throw new MissingPhoto();
    delete sheet.views[angle];
    sheet.shots = sheet.shots.filter((s) => s.angle !== angle);
  } else {
    const board = state.boards.find((b) => b.shot === v.board?.shot && b.stamp === v.board.stamp);
    if (!board) throw new ProductSourceChanged();
    const prior = sheet.shots.find((s) => s.shot === board.shot);
    if (v.action !== 'clear') {
      const { src, data } = await verified(id, kit, state, angle, signal);
      if (v.action === 'download') {
        if (prior?.angle !== angle || prior.stamp !== board.stamp) throw new ProductSourceChanged();
        const result = await image(src, data);
        const fresh = await snapshot(id, kit);
        if (
          fresh.revision !== revision ||
          fresh.sheet.kitRevision !== v.kitRevision ||
          !fresh.boards.some((b) => b.stamp === board.stamp)
        )
          throw new ProductSourceChanged();
        await verified(id, kit, fresh, angle, signal);
        return result;
      }
    }
    sheet.shots = sheet.shots.filter((s) => s.shot !== board.shot);
    if (v.action === 'assign') sheet.shots.push({ ...board, angle });
  }
  return persist(id, kit, state);
}
async function image(src: ProductSource, data: Buffer) {
  const png = await sharp(data, { raw: { width: src.width, height: src.height, channels: 4 } })
    .png()
    .toBuffer();
  return { png, digest: src.digest };
}
