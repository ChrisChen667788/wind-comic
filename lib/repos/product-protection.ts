import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { getDbDriver } from '../db-driver';
import { readLocalMedia } from '../handoff-media';
import { inventorySources } from '../project-inventory';
import { projectAttachment } from './asset-rights';
import { listAssetsByType } from './asset-repo';
import { readBrands } from './brand-kits';
import { brandLink, type BrandLink } from '../brand-kits';
import {
  validProductBox,
  type ProductBox,
  type ProductSize,
  type ProductLock,
  type ProductSource,
} from '../product-protection';

export class ProductSourceChanged extends Error {}
export class InvalidProductImage extends Error {}
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const limit = 12_000_000;
const sameLink = (a: BrandLink, b: BrandLink) =>
  a.ref === b.ref && a.fingerprint === b.fingerprint && a.revision === b.revision;
export function countChangedPixels(a: Buffer, b: Buffer, size: ProductSize, box: ProductBox) {
  if (!validProductBox(box, size) || a.length !== b.length || a.length !== 4 * size.width * size.height)
    throw new InvalidProductImage();
  let changed = 0;
  for (let y = box.top; y < box.top + box.height; y++) {
    const offset = (y * size.width + box.left) * 4,
      end = offset + box.width * 4;
    for (let i = offset; i < end; i += 4) if (a.readUInt32LE(i) !== b.readUInt32LE(i)) changed++;
  }
  return changed;
}
export async function renderProductBackdrop(
  raw: Buffer,
  size: ProductSize,
  box: ProductBox,
  color: string,
) {
  if (
    !validProductBox(box, size) ||
    typeof color !== 'string' ||
    !/^#[0-9a-f]{6}$/i.test(color) ||
    raw.length !== 4 * size.width * size.height ||
    size.width * size.height > limit
  )
    throw new InvalidProductImage();
  const bg = Buffer.from(color.slice(1) + 'ff', 'hex');
  const result = Buffer.alloc(raw.length, bg);
  for (let y = box.top; y < box.top + box.height; y++) {
    const start = (y * size.width + box.left) * 4;
    raw.copy(result, start, start, start + box.width * 4);
  }
  const png = await sharp(result, { raw: { width: size.width, height: size.height, channels: 4 } })
    .png()
    .toBuffer();
  const { data, info } = await sharp(png, { limitInputPixels: limit })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (
    info.width !== size.width ||
    info.height !== size.height ||
    countChangedPixels(raw, data, size, box) !== 0 ||
    !data.equals(result)
  )
    throw new InvalidProductImage();
  return png;
}
type RecordRow = { revision: number; spec: string };
export async function readProductLock(project: string, kit: string): Promise<ProductLock | null> {
  const saved = await getDbDriver().get<RecordRow>(
    "SELECT revision,spec FROM project_product_views WHERE project_id=? AND kit_id=? AND slot='protection'",
    [project, kit],
  );
  if (!saved) return null;
  return { ...JSON.parse(saved.spec), revision: saved.revision };
}
export async function loadOriginal(
  project: string,
  kit: string,
  version: number,
  link: BrandLink,
  signal?: AbortSignal,
) {
  const { kits, rights } = await readBrands(project);
  if (!kits.some((k) => k.id === kit && k.revision === version && k.ready))
    throw new ProductSourceChanged();
  const row = rights.rows.find((r) => r.kind === 'prop' && r.state === 'ok' && sameLink(r, link));
  if (!row) throw new ProductSourceChanged();
  const items = await listAssetsByType(project, 'prop');
  for (const item of items) {
    const url = inventorySources(item)[row.slot - 1];
    if (!url) continue;
    const ref = projectAttachment(project, item.id, row.slot - 1, url, item.version);
    if (ref.ref !== row.ref || ref.fingerprint !== row.fingerprint) continue;
    const image = await readLocalMedia(url, signal);
    if (image.state !== 'ready' || image.bytes.length > 24 * 1024 ** 2) throw new InvalidProductImage();
    const bytes = image.bytes;
    try {
      const { data, info } = await decodeOriginal(bytes);
      const src: ProductSource = {
        width: info.width,
        height: info.height,
        digest: hash(bytes),
        asset: brandLink(row),
        kitId: kit,
        kitRevision: version,
      };
      return { data, src };
    } catch {
      throw new InvalidProductImage();
    }
  }
  throw new ProductSourceChanged();
}
export async function protectProduct(project: string, kit: string, input: unknown, signal?: AbortSignal) {
  const v = input as ProductLock & { action: string; color: string };
  if (
    !v ||
    !Number.isSafeInteger(v.kitRevision) ||
    !Number.isSafeInteger(v.revision) ||
    v.revision < 0 ||
    !v.asset ||
    !['preview', 'approve', 'render'].includes(v.action)
  )
    throw new InvalidProductImage();
  const current = await readProductLock(project, kit);
  if ((v.action !== 'preview' && v.kitId !== kit) || v.revision !== (current?.revision ?? 0))
    throw new ProductSourceChanged();
  const { src, data } = await loadOriginal(project, kit, v.kitRevision, v.asset, signal);
  if (v.action === 'preview') {
    const png = await sharp(data, { raw: { width: src.width, height: src.height, channels: 4 } })
      .png()
      .toBuffer();
    return { png, src };
  }
  if (v.digest !== src.digest || v.width !== src.width || v.height !== src.height)
    throw new ProductSourceChanged();
  if (!validProductBox(v.box, src)) throw new InvalidProductImage();
  const { left, top, width, height } = v.box;
  const box = { left, top, width, height },
    spec = { ...src, box };
  if (v.action === 'approve') {
    const args = [JSON.stringify(spec), project, kit],
      db = getDbDriver();
    const result = current
      ? await db.run(
          "UPDATE project_product_views SET spec=?,revision=revision+1 WHERE project_id=? AND kit_id=? AND slot='protection' AND revision=?",
          [...args, current.revision],
        )
      : await db.run(
          "INSERT INTO project_product_views(spec,project_id,kit_id,slot,revision) VALUES(?,?,?,'protection',1) ON CONFLICT(project_id,kit_id,slot) DO NOTHING",
          args,
        );
    if (result.changes !== 1) throw new ProductSourceChanged();
    return { saved: { ...spec, revision: v.revision + 1 } };
  }
  if (
    !current ||
    current.kitId !== kit ||
    current.digest !== src.digest ||
    current.kitRevision !== src.kitRevision ||
    !sameLink(current.asset, src.asset) ||
    JSON.stringify(current.box) !== JSON.stringify(box)
  )
    throw new ProductSourceChanged();
  const png = await renderProductBackdrop(data, src, box, v.color);
  const again = await readProductLock(project, kit);
  if (again?.revision !== current.revision) throw new ProductSourceChanged();
  // Re-read the source and rights before returning a file. Same-path replacements must invalidate the approval.
  const check = await loadOriginal(project, kit, v.kitRevision, v.asset, signal);
  if (check.src.digest !== src.digest) throw new ProductSourceChanged();
  return { png, src, verified: box.width * box.height };
}

async function decodeOriginal(bytes: Buffer) {
  const input = sharp(bytes, { limitInputPixels: limit, failOn: 'error' }),
    meta = await input.metadata();
  if (
    !meta.format ||
    !['png', 'jpeg', 'webp'].includes(meta.format) ||
    (meta.pages ?? 1) !== 1 ||
    meta.depth !== 'uchar' ||
    meta.space !== 'srgb'
  )
    throw new InvalidProductImage();
  const { data, info } = await input.autoOrient().ensureAlpha().raw().toBuffer({ resolveWithObject: true });

  return { data, info };
}
export async function cleanProductPng(bytes: Buffer) {
  const { data, info } = await decodeOriginal(bytes);
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png()
    .toBuffer();
}
