import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { inventorySources } from '../project-inventory';
import { readLocalMedia } from '../handoff-media';
import {
  locationSpec,
  samePhoto,
  type LocationCard,
  type LocationOption,
  type LocationPhoto,
} from '../location-cards';
import { listAssetsByType } from './asset-repo';
import { projectAttachment, projectRights } from './asset-rights';

const digest = (v: Buffer | string) => createHash('sha256').update(v).digest('hex');
export class LocationConflict extends Error {}
type Row = { location_id: string; revision: number; spec: string };
function fromRow(row: Row): LocationCard {
  const data = JSON.parse(row.spec);
  const spec = locationSpec(data);
  if (!spec || !data.digest || !/^[a-f0-9]{64}$/.test(data.digest)) throw new Error('Invalid location');
  return { ...spec, id: row.location_id, revision: row.revision, digest: data.digest };
}
// Keep the actual storage locator on the server. The browser selects a registered attachment.
async function images(id: string, editable: boolean, db: DbExecutor) {
  const rights = await projectRights(id, 'public', editable, db);
  const byRef = new Map(rights.rows.map((r) => [r.ref, r]));
  const urls = new Map<string, string>(),
    photos: LocationOption[] = [];
  for (const row of await listAssetsByType(id, 'scene', db)) {
    for (const [slot, url] of inventorySources(row).entries()) {
      if (!url?.startsWith('/api/serve-file?')) continue;
      const { ref, fingerprint } = projectAttachment(id, row.id, slot, url, row.version);
      const r = byRef.get(ref);
      if (!r || r.fingerprint !== fingerprint) continue;
      photos.push(r);
      urls.set(ref, url);
    }
  }
  return { photos, urls };
}
async function loadPhoto(id: string, p: LocationPhoto) {
  const { photos, urls } = await images(id, false, getDbDriver());
  const url = urls.get(p.ref);
  if (
    !url ||
    !samePhoto(
      p,
      photos.find((x) => x.ref === p.ref),
    )
  )
    throw new LocationConflict();
  const file = await readLocalMedia(url);
  if (file.state !== 'ready') throw new LocationConflict();
  try {
    const image = sharp(file.bytes, { limitInputPixels: 40000000, failOn: 'error' });
    const info = await image.metadata();
    if (!['png', 'jpeg', 'webp', 'avif', 'heif'].includes(info.format || '') || (info.pages || 1) !== 1)
      throw new LocationConflict();
    // Re-encode without EXIF, including GPS coordinates and photographer contacts.
    const bytes = await image
      .rotate()
      .resize(1280, 960, { fit: 'inside', withoutEnlargement: true })
      .webp()
      .toBuffer();
    return { bytes, digest: digest(file.bytes) };
  } catch {
    throw new LocationConflict();
  }
}
export async function readLocations(id: string, editable: boolean) {
  const db = getDbDriver();
  const [rows, { photos }] = await Promise.all([
    db.query<Row>(
      'SELECT location_id,revision,spec FROM project_locations WHERE project_id=? ORDER BY identity_key',
      [id],
    ),
    images(id, editable, db),
  ]);
  return {
    editable,
    photos,
    cards: rows.map(fromRow).sort((a, b) => a.area.localeCompare(b.area) || a.name.localeCompare(b.name)),
  };
}
export async function locationImage(id: string, location: string, revision: number) {
  const row = await getDbDriver().get<Row>(
    'SELECT location_id,revision,spec FROM project_locations WHERE project_id=? AND location_id=? AND revision=?',
    [id, location, revision],
  );
  if (!row) throw new LocationConflict();
  const card = fromRow(row),
    photo = await loadPhoto(id, card.photo);
  if (photo.digest !== card.digest) throw new LocationConflict();
  return photo.bytes;
}
export async function saveLocation(id: string, actor: string, input: unknown) {
  const spec = locationSpec(input);
  if (!spec) return null;
  const { revision, id: key } = input as LocationCard;
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    (revision === 0 ? key !== undefined : typeof key !== 'string' || !/^[a-f0-9-]{36}$/.test(key))
  )
    return null;
  const identity = digest(JSON.stringify([spec.name.toLowerCase(), spec.area.toLowerCase()]));
  const { digest: checksum } = await loadPhoto(id, spec.photo);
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
      throw new LocationConflict();
    const { photos } = await images(id, false, tx);
    if (
      !samePhoto(
        spec.photo,
        photos.find((x) => x.ref === spec.photo.ref),
      )
    )
      throw new LocationConflict();
    if (revision > 0) {
      const old = await tx.get<Row>(
        'SELECT location_id,revision,spec FROM project_locations WHERE project_id=? AND location_id=? AND revision=?',
        [id, key, revision],
      );
      if (!old) throw new LocationConflict();
      const before = fromRow(old);
      if (
        before.photo.ref === spec.photo.ref &&
        before.photo.revision === spec.photo.revision &&
        before.digest !== checksum
      )
        throw new LocationConflict();
    }
    const saved = JSON.stringify({ ...spec, digest: checksum });
    const location = key || randomUUID();
    const duplicate = await tx.get(
      'SELECT location_id FROM project_locations WHERE project_id=? AND identity_key=? AND location_id<>?',
      [id, identity, location],
    );
    if (duplicate) throw new LocationConflict();
    const result =
      revision === 0
        ? await tx.run(
            'INSERT INTO project_locations(project_id,location_id,identity_key,revision,spec) VALUES(?,?,?,1,?) ON CONFLICT DO NOTHING',
            [id, location, identity, saved],
          )
        : await tx.run(
            'UPDATE project_locations SET identity_key=?,spec=?,revision=revision+1 WHERE project_id=? AND location_id=? AND revision=?',
            [identity, saved, id, location, revision],
          );
    if (result.changes !== 1) throw new LocationConflict();
    return { id: location, revision: revision + 1 };
  });
}
