import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { constants } from 'node:fs';
import { lstat, link, mkdir, open, readdir, unlink } from 'node:fs/promises';
import sharp from 'sharp';
import { getDbDriver } from './db-driver';
import { listProjectAssets, type AssetRow } from './repos/asset-repo';
import {
  buildProjectInventory,
  inventorySources,
  inventoryAssetId,
  InventoryTooLarge,
} from './project-inventory';
import { currentProjectAssets } from './storyboard-latest';
import { maxManifestRows, publicAssetKind } from './portable-manifest';
import { LOCAL_STORAGE_ROOT, isS3Mode } from './storage';
import { isServeFilePathAllowed, verifyServeFileSig } from './serve-file-sign';
import { verifyMedia } from './handoff-restore';
import { maxRelinkBytes, type RelinkScan } from './media-relink-format';

type Fingerprint = { sha256: string; bytes: number };
type Index = Record<string, Fingerprint>;
type Reference = { row: AssetRow; slot: number; ref: string; key?: string; local?: string; url: string };
const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
export class RelinkError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const conflict = () => new RelinkError(409, '素材或文件已变化，请重新查找。');

function references(rows: AssetRow[]) {
  const refs: Reference[] = [];
  for (const row of currentProjectAssets(rows)) {
    const sources = inventorySources(row);
    for (const [slot, url] of sources.entries()) {
      if (!url?.startsWith('/api/serve-file?')) continue;
      const ref = sha(JSON.stringify([row.project_id, row.id, slot, url]));
      const key = /^\/api\/serve-file\?key=([0-9a-f]{32})$/.exec(url)?.[1];
      if (key) refs.push({ row, slot, ref, url, key });
      else {
        const query = new URLSearchParams(url.split('?')[1]);
        const local = query.get('path');
        if (
          local &&
          !query.has('key') &&
          !query.has('proxy') &&
          verifyServeFileSig(local, query.get('sig')) &&
          isServeFilePathAllowed(local)
        )
          refs.push({ row, slot, ref, url, local });
      }
      if (refs.length > maxManifestRows) throw new InventoryTooLarge();
    }
  }
  return refs;
}
async function project(id: string) {
  if (isS3Mode()) throw new RelinkError(409, '当前工作室使用对象存储，请先核对远端文件。');
  const rows = await listProjectAssets(id);
  if (rows.length > maxManifestRows) throw new InventoryTooLarge();
  const saved = await getDbDriver().get<{ fingerprints: string }>(
    'SELECT fingerprints FROM project_media_index WHERE project_id=?',
    [id],
  );
  const index: Index = saved ? JSON.parse(saved.fingerprints) : {};
  return { rows, index, refs: references(rows), before: saved?.fingerprints ?? null };
}

export async function rememberMedia(id: string, signal?: AbortSignal) {
  const { rows, index, refs, before } = await project(id);
  const manifest = await buildProjectInventory(id, rows, signal);
  const assets = new Map(manifest.assets.map((a) => [a.asset, a.files]));
  const next: Index = {};
  let recorded = 0,
    retained = 0,
    changed = 0;
  for (const r of refs) {
    const file = assets.get(inventoryAssetId(id, r.row.id))?.[r.slot];
    if (file?.state === 'ready' && (!r.key || file.sha256.startsWith(r.key))) {
      if (index[r.ref] && index[r.ref].sha256 !== file.sha256) {
        next[r.ref] = index[r.ref];
        changed++;
        continue;
      }
      next[r.ref] = { sha256: file.sha256, bytes: file.bytes };
      recorded++;
    } else if (index[r.ref]) {
      next[r.ref] = index[r.ref];
      retained++;
    }
  }
  signal?.throwIfAborted();
  // Two editors can record concurrently. Never let a late scan replace a newer index.
  const result = await getDbDriver().run(
    'INSERT INTO project_media_index(project_id,fingerprints,updated_at) VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET fingerprints=excluded.fingerprints,updated_at=excluded.updated_at WHERE project_media_index.fingerprints=?',
    [id, JSON.stringify(next), new Date().toISOString(), before],
  );
  if (result.changes !== 1) throw conflict();
  return { recorded, retained, changed, skipped: refs.length - recorded - retained - changed };
}
async function absent(path: string) {
  try {
    await lstat(path);
    return false;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return true;
    throw e;
  }
}
async function localKeys() {
  try {
    return new Set((await readdir(LOCAL_STORAGE_ROOT)).map((f) => f.slice(0, 32)));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return new Set<string>();
    throw e;
  }
}

export async function findMissingMedia(id: string, signal?: AbortSignal): Promise<RelinkScan> {
  const { index, refs } = await project(id);
  const keys = await localKeys();
  const result: RelinkScan = { missing: [], unverified: 0, oversized: 0 };
  for (const r of refs) {
    signal?.throwIfAborted();
    if (r.key ? keys.has(r.key) : !(await absent(r.local!))) continue;
    const expected = index[r.ref];
    const digest = expected?.sha256 || r.key;
    if (!digest) {
      result.unverified++;
      continue;
    }
    if (expected?.bytes > maxRelinkBytes) {
      result.oversized++;
      continue;
    }
    result.missing.push({
      ref: r.ref,
      match: sha(digest),
      full: !!expected,
      bytes: expected?.bytes ?? null,
      kind: publicAssetKind(r.row.type),
      shot: r.row.shot_number,
      version: r.row.version,
      slot: r.slot,
    });
  }
  return result;
}

async function extension(data: Buffer, signal?: AbortSignal) {
  const header = data.toString('latin1', 0, 12);
  const format =
    header.slice(4, 8) === 'ftyp'
      ? 'mp4'
      : header.startsWith('RIFF') && header.endsWith('WAVE')
        ? 'wav'
        : header.startsWith('ID3') || (data[0] === 255 && (data[1] & 0xe0) === 0xe0 && data[1] !== 216)
          ? 'mp3'
          : null;
  try {
    if (format) {
      await verifyMedia(format, data, signal);
      return '.' + format;
    }
    if (!(
      header.startsWith('\x89PNG') ||
      header.startsWith('\xff\xd8\xff') ||
      (header.startsWith('RIFF') && header.endsWith('WEBP'))
    ))
      throw Error();
    const image = sharp(data, { limitInputPixels: 32_000_000 });
    const metadata = await image.metadata();
    if (!['png', 'jpeg', 'webp'].includes(metadata.format || '') || (metadata.pages ?? 1) > 1) throw Error();
    await image.resize(1, 1).toBuffer();
    return metadata.format === 'jpeg' ? '.jpg' : '.' + metadata.format;
  } catch {
    throw new RelinkError(415, '请使用可读取的 PNG、JPG、WebP、MP4、WAV 或 MP3 文件。');
  }
}

// Restore into the managed content store only. Never write to an old signed path.
// A completed file is linked into place without replacing existing content.
async function putMissing(data: Buffer, digest: string, ext: string, signal?: AbortSignal) {
  await mkdir(LOCAL_STORAGE_ROOT, { recursive: true });
  const key = digest.slice(0, 32);
  const prior = (await readdir(LOCAL_STORAGE_ROOT)).filter((name) => name.startsWith(key));
  if (prior.length) {
    if (prior.length !== 1 || prior[0] !== key + ext) throw conflict();
    const path = join(LOCAL_STORAGE_ROOT, prior[0]);
    const stat = await lstat(path);
    if (!stat.isFile() || stat.size !== data.byteLength) throw conflict();
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const current = await file.stat();
      if (
        !current.isFile() ||
        current.size !== data.byteLength ||
        current.ino !== stat.ino ||
        current.dev !== stat.dev
      )
        throw conflict();
      const stored = createHash('sha256');
      for await (const chunk of file.createReadStream({ autoClose: false, end: data.byteLength - 1, signal }))
        stored.update(chunk);
      if (stored.digest('hex') !== digest) throw conflict();
    } finally {
      await file.close();
    }
    return;
  }
  const tmp = join(LOCAL_STORAGE_ROOT, '.restore-' + randomUUID());
  const file = await open(tmp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(data, { signal });
      await file.sync();
    } finally {
      await file.close();
    }
    signal?.throwIfAborted();
    await link(tmp, join(LOCAL_STORAGE_ROOT, key + ext));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw conflict();
    throw e;
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

export async function restoreMedia(id: string, ref: string, data: Buffer, signal?: AbortSignal) {
  if (data.length > maxRelinkBytes) throw new RelinkError(413, '单个文件请控制在 128 MiB 以内。');
  const digest = sha(data);
  const { refs, index } = await project(id);
  const item = refs.find((r) => r.ref === ref);
  if (!item) throw conflict();
  const expected = index[item.ref];
  if (
    (!expected && !item.key) ||
    (item.key && !digest.startsWith(item.key)) ||
    (expected && (expected.bytes !== data.byteLength || expected.sha256 !== digest))
  )
    throw new RelinkError(422, '内容与原素材不符，未绑定。');
  const ext = await extension(data, signal);
  const fresh = await project(id);
  const target = fresh.refs.find((r) => r.ref === ref);
  if (!target || fresh.index[ref]?.sha256 !== expected?.sha256) throw conflict();
  if (target.key ? (await localKeys()).has(target.key) : !(await absent(target.local!))) throw conflict();
  signal?.throwIfAborted();
  await putMissing(data, digest, ext, signal);
  const url = '/api/serve-file?key=' + digest.slice(0, 32);
  if (target.local) {
    const { row, slot } = target;
    const urls = JSON.parse(row.media_urls || '[]');
    if (!Array.isArray(urls)) throw conflict();
    if (urls[slot] === target.url) urls[slot] = url;
    const persistent = slot === 0 ? url : row.persistent_url;
    signal?.throwIfAborted();
    // This is the same take. Render-loop reads version and updated_at as attempt count and duration.
    const result = await getDbDriver().run(
      "UPDATE project_assets SET persistent_url=?,media_urls=? WHERE id=? AND project_id=? AND version=? AND updated_at=? AND COALESCE(media_urls,'')=? AND COALESCE(persistent_url,'')=?",
      [
        persistent,
        JSON.stringify(urls),
        row.id,
        id,
        row.version,
        row.updated_at,
        row.media_urls ?? '',
        row.persistent_url ?? '',
      ],
    );
    if (result.changes !== 1) throw conflict();
  }
  return { restored: true };
}
