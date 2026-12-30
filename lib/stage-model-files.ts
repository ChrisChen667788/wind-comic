/**
 * lib/stage-model-files — 按地址取模型的网格(v13.35)。服务端专用(读盘)。
 *
 * 布局草图要画真实的三角面:自带白模在 public/ 下,用户的在内容寻址存储里(多机部署时会从对象存储回源)。
 * 地址就是内容的身份(内容哈希 / 随版本发布的文件),所以解析结果可以放心缓存。
 */
import fs from 'node:fs';
import path from 'node:path';
import { readGlb } from './glb';
import type { RasterMesh } from './stage-raster';
import { isStageModelUrl } from './stage-props';
import type { StageScene } from './stage-blocking';

/** 按三角面数算的缓存上限:约 200 万面 ≈ 72MB */
const CACHE_MAX_FLOATS = 18_000_000;
const cache = new Map<string, RasterMesh>();

function remember(url: string, mesh: RasterMesh): void {
  cache.set(url, mesh);
  let total = 0;
  for (const m of cache.values()) total += m.positions.length;
  for (const [k, m] of cache) {          // Map 按插入顺序 = 最久没用的在前
    if (total <= CACHE_MAX_FLOATS || k === url) break;
    cache.delete(k);
    total -= m.positions.length;
  }
}

export async function readModelFile(url: string): Promise<Buffer | null> {
  const builtin = url.match(/^\/stage-models\/([a-z0-9-]+\.glb)$/);
  if (builtin) return fs.promises.readFile(path.join(process.cwd(), 'public', 'stage-models', builtin[1])).catch(() => null);
  const key = url.match(/key=([a-f0-9]{32})$/)?.[1];
  if (!key) return null;
  const { resolveByKeyOrFetch } = await import('./asset-storage');
  const f = await resolveByKeyOrFetch(key);
  return f ? fs.promises.readFile(f.absPath).catch(() => null) : null;
}

/** 比较和导出必须核对当前原件，不能使用上次排练留下的网格缓存。 */
export async function readVerifiedStageModel(url: string) {
  if (!isStageModelUrl(url) || !url.startsWith('/api/serve-file?key=')) return null;
  const { contentHashKey } = await import('./storage');
  const { MODEL_FILE_MAX_MB } = await import('./stage-models');
  const source = await readModelFile(url);
  if (!source || source.length > MODEL_FILE_MAX_MB * 1024 * 1024) return null;
  return url === '/api/serve-file?key=' + contentHashKey(source) ? source : null;
}

export async function readVerifiedMesh(url: string): Promise<RasterMesh | null> {
  const source = await readVerifiedStageModel(url);
  if (!source) return null;
  const parsed = readGlb(source);
  return parsed.ok ? parsed.mesh : null;
}

/** 取一个模型的网格;文件没了 / 读不了返回 null(草图里画成同尺寸的方块) */
export async function loadStageMesh(url: string): Promise<RasterMesh | null> {
  if (!isStageModelUrl(url)) return null;
  const hit = cache.get(url);
  if (hit) { cache.delete(url); cache.set(url, hit); return hit; }
  const buf = await readModelFile(url);
  const r = buf ? readGlb(buf) : null;
  if (!r?.ok) {
    console.warn(`[stage-models] 读不到模型 ${url}:${r ? r.error : '文件不存在'} —— 草图里先画成方块`);
    return null;
  }
  const mesh: RasterMesh = { positions: r.mesh.positions, parts: r.mesh.parts, min: r.mesh.min, max: r.mesh.max };
  remember(url, mesh);
  return mesh;
}

/** 这一镜用到的全部网格 */
export async function loadStageMeshes(scene: StageScene): Promise<Map<string, RasterMesh>> {
  const urls = new Set([...(scene.props || []).map((p) => p.url), ...(scene.actors || []).flatMap((a) => (a.standIn ? [a.standIn.url] : []))]);
  const out = new Map<string, RasterMesh>();
  for (const url of urls) {
    const m = await loadStageMesh(url);
    if (m) out.set(url, m);
  }
  return out;
}
