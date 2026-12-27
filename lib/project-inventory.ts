import { createHash } from 'node:crypto';
import { open, realpath, stat } from 'node:fs/promises';
import { constants, type Stats } from 'node:fs';
import path from 'node:path';
import { serveFileToLocalPath } from './first-frame';
import { serveFileAllowedRoots } from './serve-file-sign';
import type { AssetRow } from './repos/asset-repo';
import { currentProjectAssets } from './storyboard-latest';
import {
  projectManifestFormat, projectManifestVersion, maxManifestRows, publicAssetKind,
  type FileRecord, type ProjectManifest,
} from './portable-manifest';

function sameFile(a: Stats, b: Stats): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.ctimeMs === b.ctimeMs && a.mtimeMs === b.mtimeMs;
}

const MAX_SCAN = 2 * 1024 ** 3;
const needsMedia = new Set(['storyboard','storyboard-sketch','video','final_video','audio','shot-audio','voice','music','sfx','cover']);
export class InventoryTooLarge extends Error {}

export function inventorySources(row: AssetRow): (string | null)[] {
  let media:unknown;
  try { media=JSON.parse(row.media_urls || '[]'); } catch { media=null; }
  const list = Array.isArray(media) ? media.map(url=>typeof url==='string' && url ? url : null) : [null];
  // The persistent copy replaces the first external link, not the other attachments.
  if (row.persistent_url) list[0]=row.persistent_url;
  if (!list.length && needsMedia.has(row.type)) list.push(null);
  return list;
}

export function inventoryAssetId(projectId:string, assetId:string) {
  return createHash('sha256').update(JSON.stringify([projectId,assetId])).digest('hex');
}

export async function buildProjectInventory(projectId:string, input:AssetRow[], signal?:AbortSignal):Promise<ProjectManifest> {
  const rows = input.filter(r=>r.project_id===projectId);
  const selected = currentProjectAssets(rows).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  if (selected.length > maxManifestRows) throw new InventoryTooLarge();
  const roots = await Promise.all(serveFileAllowedRoots().map(root=>realpath(root).catch(()=>null)));
  const seen = new Map<string,{snapshot: Stats; record: FileRecord}>();
  let remaining=MAX_SCAN;
  async function inspect(url:string|null):Promise<FileRecord> {
    if (!url) return {state:'unavailable'};
    if (/^https?:[/][/]/i.test(url)) return {state:'external'};
    if (!url.startsWith('/api/serve-file?')) return {state:'invalid'};
    const resolved=serveFileToLocalPath(url);
    if (!resolved) return {state:'unavailable'};
    try {
      const file=await realpath(resolved);
      if (!roots.some(r=>r && file.startsWith(r+path.sep))) return {state:'invalid'};
      const initial=await stat(file);
      if (!initial.isFile()) return {state:'invalid'};
      const cached=seen.get(file);
      if (cached) return sameFile(initial, cached.snapshot) ? cached.record : {state:'unavailable'};
      const handle=await open(file,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const before=await handle.stat();
        if (!before.isFile() || !before.size || !sameFile(initial,before)) return {state:'unavailable'};
        if (before.size>remaining) return {state:'deferred'};
        remaining-=before.size;
        const hash=createHash('sha256');
        let read=0;
        for await (const chunk of handle.createReadStream({autoClose:false,end:before.size-1,signal})) {
          read+=chunk.length;
          hash.update(chunk);
        }
        const after=await handle.stat();
        // Editors may replace a path atomically while its old descriptor remains readable.
        if (read!==before.size || !sameFile(before,after) ||
            (await realpath(resolved))!==file || !sameFile(before,await stat(file))) return {state:'unavailable'};
        const entry:FileRecord={state:'ready',bytes:read,sha256:hash.digest('hex')};
        seen.set(file,{snapshot:after,record:entry});
        return entry;
      } finally { await handle.close(); }
    } catch {
      signal?.throwIfAborted();
      return {state:'unavailable'};
    }
  }
  const assets: ProjectManifest['assets']=[];
  let count=0;
  for (const row of selected) {
    signal?.throwIfAborted();
    const files: FileRecord[]=[];
    for (const url of inventorySources(row)) {
      if (++count>maxManifestRows) throw new InventoryTooLarge();
      signal?.throwIfAborted();
      files.push(await inspect(url));
    }
    const shot=row.shot_number;
    assets.push({
      asset:inventoryAssetId(projectId,row.id),
      kind:publicAssetKind(row.type),shot:shot!=null && Number.isSafeInteger(shot) && shot>0 ? shot : null, files,
    });
  }
  return {format:projectManifestFormat,version:projectManifestVersion,assets};
}
