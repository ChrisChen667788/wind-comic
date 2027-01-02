import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { getDbDriver, type DbExecutor } from '../db-driver';
import { readLocalMedia } from '../handoff-media';
import { inventorySources } from '../project-inventory';
import { isPlaceholderAsset } from '../placeholder-provenance';
import { samePhoto, type LocationCard } from '../location-cards';
import { validFrameRegion, type FrameRegion } from '../frame-note';
import type { LandmarkPair, LandmarkMenu, PairKey, StructureNote, BoardChoice } from '../landmark-review';
import { projectRights, projectAttachment } from './asset-rights';
import { locationImage, readLocations, LocationConflict } from './location-cards';
import { listLatestStoryboards } from './asset-repo';
export class ReviewChanged extends LocationConflict {}
const digest = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
type Input = BoardChoice & { url: string };
const place = (card: LocationCard) => ({
  title: card.area + ' · ' + card.name,
  location: card.id,
  revision: card.revision,
});
async function available(id: string, db: DbExecutor) {
  const rows = (await projectRights(id, 'internal', false, db)).rows;
  const grants = new Map(rows.filter((x) => x.state === 'ok').map((x) => [x.ref, x]));
  const shots: Input[] = [];
  for (const asset of await listLatestStoryboards(id, db)) {
    if (!asset.shot_number || asset.shot_number < 1 || isPlaceholderAsset(asset)) continue;
    for (const [i, url] of inventorySources(asset).entries()) {
      if (!url?.startsWith('/api/serve-file?')) continue;
      const { ref, fingerprint } = projectAttachment(id, asset.id, i, url, asset.version);
      const grant = grants.get(ref);
      if (!grant || grant.fingerprint !== fingerprint) continue;
      const board = digest(JSON.stringify([id, ref, fingerprint, grant.revision]));
      shots.push({ board, shot: asset.shot_number, version: asset.version, slot: i + 1, url });
    }
  }
  return shots.sort((a, b) => a.shot - b.shot || a.slot - b.slot);
}
function publicChoice(input: Input): BoardChoice {
  const { board, shot, slot, version } = input;
  return { board, shot, slot, version };
}
export async function landmarkMenu(id: string, editable: boolean): Promise<LandmarkMenu> {
  const db = getDbDriver();
  const { cards, photos } = await readLocations(id, false);
  const byRef = new Map(photos.map((x) => [x.ref, x]));
  const places = cards.filter((x) => samePhoto(x.photo, byRef.get(x.photo.ref))).map(place);
  const boards = (await available(id, db)).map(publicChoice);
  const saved = await db.query<{ spec: string }>(
    'SELECT spec FROM project_landmark_reviews WHERE project_id=? ORDER BY created DESC,note_id',
    [id],
  );
  return { places, boards, notes: saved.map((x) => JSON.parse(x.spec)), editable };
}
function validKey(x: PairKey) {
  return (
    x &&
    typeof x.location === 'string' &&
    /^[a-f0-9-]{36}$/.test(x.location) &&
    Number.isSafeInteger(x.revision) &&
    x.revision > 0 &&
    typeof x.board === 'string' &&
    /^[a-f0-9]{64}$/.test(x.board)
  );
}
async function pairData(id: string, key: PairKey, signal?: AbortSignal) {
  if (!validKey(key)) throw new ReviewChanged();
  const { cards } = await readLocations(id, false);
  const card = cards.find((c) => c.id === key.location && c.revision === key.revision);
  const board = (await available(id, getDbDriver())).find((b) => b.board === key.board);
  if (!board || !card) throw new ReviewChanged();
  const reference = await locationImage(id, key.location, key.revision);
  const file = await readLocalMedia(board.url, signal);
  if (file.state !== 'ready') throw new ReviewChanged();
  const binding = digest(JSON.stringify([place(card), card.digest, key.board, digest(file.bytes)]));
  return { reference, bytes: file.bytes, anchor: { ...place(card), ...publicChoice(board), binding } };
}
export async function landmarkPair(id: string, key: PairKey, signal?: AbortSignal): Promise<LandmarkPair> {
  const { reference, bytes, anchor } = await pairData(id, key, signal);
  try {
    const image = sharp(bytes, { limitInputPixels: 40000000, failOn: 'error' });
    const meta = await image.metadata();
    if (!['jpeg', 'webp', 'png', 'avif', 'heif'].includes(meta.format || '') || (meta.pages || 1) !== 1)
      throw new ReviewChanged();
    const render = await image
      .rotate()
      .resize(1600, 1200, { fit: 'inside', withoutEnlargement: true })
      .webp()
      .toBuffer();
    const data = (buf: Buffer) => 'data:image/webp;base64,' + buf.toString('base64');
    return { reference: data(reference), render: data(render), anchor };
  } catch {
    throw new ReviewChanged();
  }
}
const clean = ({ x, y, w, h }: FrameRegion) => ({ x, y, w, h });
export async function saveLandmark(id: string, actor: string, value: unknown, signal?: AbortSignal) {
  const input = value as StructureNote;
  if (
    !validKey(input) ||
    !validFrameRegion(input.reference) ||
    !validFrameRegion(input.render) ||
    typeof input.binding !== 'string' ||
    !/^[a-f0-9]{64}$/.test(input.binding) ||
    typeof input.comment !== 'string'
  )
    return null;
  const comment = input.comment.trim();
  const check = comment.normalize('NFKC');
  if (
    !comment ||
    comment.length > 180 ||
    check.length > 180 ||
    !/^[\p{L}\p{M}\p{N} 。，、!?！？,.:()《》“”·-]+$/u.test(check) ||
    /\d{8,}|[a-z0-9-]{28,}|[a-z\d-]+\.[a-z]{2,}\b|\b(?:sk-|ms-|ghp)[a-z0-9-]{6,}/i.test(check)
  )
    return null;
  const { anchor } = await pairData(id, input, signal);
  if (input.binding !== anchor.binding) throw new ReviewChanged();
  const note: StructureNote = {
    ...anchor,
    id: randomUUID(),
    created: new Date().toISOString(),
    comment,
    reference: clean(input.reference),
    render: clean(input.render),
  };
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
      throw new ReviewChanged();
    const card = await tx.get<{ spec: string }>(
      'SELECT spec FROM project_locations WHERE project_id=? AND location_id=? AND revision=?' + lock,
      [id, anchor.location, anchor.revision],
    );
    if (!card) throw new ReviewChanged();
    const photo: LocationCard['photo'] = JSON.parse(card.spec).photo;
    if (
      !samePhoto(
        photo,
        (await projectRights(id, 'public', false, tx)).rows.find((x) => x.ref === photo.ref),
      )
    )
      throw new ReviewChanged();
    if (!(await available(id, tx)).some((x) => x.board === anchor.board)) throw new ReviewChanged();
    signal?.throwIfAborted();
    await tx.run('INSERT INTO project_landmark_reviews(project_id,note_id,created,spec) VALUES(?,?,?,?)', [
      id,
      note.id,
      note.created,
      JSON.stringify(note),
    ]);
    return note;
  });
}
