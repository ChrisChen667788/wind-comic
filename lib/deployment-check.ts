import { constants } from 'node:fs';
import { access, stat, statfs } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { inspectMediaTools } from './ffmpeg-bin';
import { LOCAL_STORAGE_ROOT } from './storage';
import type { DbDriver } from './db-driver';
import type { CheckValue, DeploymentReport } from './deployment-report';

function pathError(error: unknown): CheckValue {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === 'ENOENT') return { state: 'missing' };
  if (code === 'ENOTDIR') return { state: 'wrongType' };
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return { state: 'denied' };
  return { state: 'unknown' };
}
export async function inspectFolder(folder: string): Promise<CheckValue> {
  try {
    if (!(await stat(folder)).isDirectory()) return { state: 'wrongType' };
    await access(folder, constants.R_OK | constants.W_OK | constants.X_OK);
  } catch (error) {
    return pathError(error);
  }
  try {
    const volume = await statfs(folder, { bigint: true });
    const bytes = volume.bavail * volume.bsize;
    if (volume.bsize <= BigInt(0) || volume.bavail < BigInt(0) || bytes > BigInt(Number.MAX_SAFE_INTEGER))
      return { state: 'capacityUnknown' };
    return { state: bytes === BigInt(0) ? 'noSpace' : 'ok', freeBytes: Number(bytes) };
  } catch {
    return { state: 'capacityUnknown' };
  }
}
async function assetsStatus(assets: string, root: string) {
  const direct = await inspectFolder(assets);
  if (direct.state !== 'missing') return direct;
  // New installations may not have stored any assets yet. Do not create
  // directories on a read-only inspection, or count a parent as the asset volume.
  for (let parent = dirname(assets); ; parent = dirname(parent)) {
    const result = await inspectFolder(parent);
    if (result.state !== 'missing' || parent === root || dirname(parent) === parent)
      return result.state === 'ok' ? { state: 'absent' as const } : result;
  }
}
async function database(db: DbDriver): Promise<CheckValue> {
  const configured = (process.env.DB_DRIVER || 'sqlite').toLowerCase();
  if (
    configured === 'pg' || configured === 'postgres'
      ? db.dialect !== 'postgres'
      : configured !== 'sqlite' || db.dialect !== 'sqlite'
  )
    return { state: 'driverMismatch' };
  try {
    const row = await db.get<{ ready: number }>('SELECT 1 AS ready');
    return { state: row?.ready === 1 ? 'ok' : 'unreachable' };
  } catch {
    return { state: 'unreachable' };
  }
}
export async function checkDeployment(
  db: DbDriver,
  roots = { data: join(process.cwd(), 'data'), assets: LOCAL_STORAGE_ROOT, temporary: tmpdir() },
): Promise<DeploymentReport> {
  const [query, data, assets, temporary] = await Promise.all([
    database(db),
    inspectFolder(roots.data),
    assetsStatus(roots.assets, roots.data),
    inspectFolder(roots.temporary),
  ]);
  return {
    driver: db.dialect,
    checks: {
      database: query,
      data,
      assets,
      temporary,
      ...inspectMediaTools(),
    },
  };
}
