import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { shouldRefuseSweep } from './cleanup-guard';
import { collectStorageReferences, type StorageReferences } from './storage-references';
import { getDbDriver } from './db-driver';
import { isS3Mode } from './storage';
import { validId, type MediaCandidate, type MediaArea, type MediaPlan } from './media-review';

const DAY = 86400000;
const TTL = 15 * 60000;
const retention = { composed: 7, exports: 7, media: 14, storage: 30 } as const;
const digest = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
type State = {
  version: 1;
  seen: Record<string, number>;
  plans: Record<string, { stamp: string; until: number; chosen: string[] }>;
};
export class ReviewBlocked extends Error {
  constructor(public reason: 'busy' | 'changed' | 'unsupported' | 'unavailable') {
    super(reason);
  }
}
export function checkLocal() {
  if (
    (process.env.DB_DRIVER || 'sqlite').trim().toLowerCase() !== 'sqlite' ||
    (process.env.STORAGE_DRIVER || 'local').trim().toLowerCase() !== 'local' ||
    isS3Mode()
  )
    throw new ReviewBlocked('unsupported');
}
function ensureDirectory(dir: string, create = false) {
  if (create && !fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw new ReviewBlocked('unavailable');
  return !!stat;
}
function load(file: string): State {
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!info) return { version: 1, seen: {}, plans: {} };
  if (!info.isFile() || info.nlink !== 1 || info.size > 32 * 1024 * 1024)
    throw new ReviewBlocked('unavailable');
  const s: State = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (
    s.version !== 1 ||
    !s.seen ||
    !s.plans ||
    Array.isArray(s.seen) ||
    Array.isArray(s.plans) ||
    !Object.entries(s.seen).every(([k, v]) => validId(k) && Number.isSafeInteger(v) && v >= 0) ||
    !Object.entries(s.plans).every(
      ([k, v]) =>
        validId(k) &&
        validId(v.stamp) &&
        Number.isSafeInteger(v.until) &&
        Array.isArray(v.chosen) &&
        v.chosen.every(validId),
    )
  )
    throw new ReviewBlocked('unavailable');
  return s;
}
function save(dir: string, file: string, state: State) {
  const tmp = path.join(dir, randomUUID() + '.tmp');
  const data = JSON.stringify(state);
  if (Buffer.byteLength(data) > 32 * 1024 * 1024) throw new ReviewBlocked('unavailable');
  fs.writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 });
  try {
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
// Only hashed identities, observation times and short-lived selections. This journal
// belongs to the data volume but is outside all serving roots and reference tables.
export async function withReview<T>(root: string, fn: (s: State, dir: string) => Promise<T>): Promise<T> {
  checkLocal();
  if (!ensureDirectory(root)) throw new ReviewBlocked('unavailable');
  const dir = path.join(root, '.media-review');
  ensureDirectory(dir, true);
  const lock = path.join(dir, 'review.lock');
  try {
    fs.mkdirSync(lock, { mode: 0o700 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new ReviewBlocked('busy');
    throw err;
  }
  try {
    const file = path.join(dir, 'review.json'),
      state = load(file);
    const result = await fn(state, dir);
    save(dir, file, state);
    return result;
  } finally {
    fs.rmdirSync(lock);
  }
}
function referenced(names: Set<string>, keys: Set<string>, name: string) {
  const lower = name.toLowerCase();
  if (names.has(lower)) return true;
  // resolveByKey also accepts shorter key prefixes and historical extensions without a dot.
  const prefix = lower.match(/^[a-f0-9]{16,64}/)?.[0];
  if (prefix) for (let n = 16; n <= prefix.length; n++) if (keys.has(prefix.slice(0, n))) return true;
  return false;
}

export async function inventory(root: string, state: State, now: number, refs: StorageReferences) {
  const names = new Set([...refs.names].map((v) => v.toLowerCase()));
  const items: MediaCandidate[] = [],
    blocked: MediaArea[] = [];
  const paths = new Map<string, string>();
  let protectedCount = 0,
    entries = 0;
  for (const area of Object.keys(retention) as MediaArea[]) {
    const days = retention[area];
    if (area === 'storage' && !ensureDirectory(path.join(root, 'storage'))) continue;
    const base = path.join(root, area === 'storage' ? 'storage/assets' : area);
    if (!ensureDirectory(base)) continue;
    let total = 0,
      count = 0;
    const rows: MediaCandidate[] = [];
    async function walk(dir: string, depth: number) {
      if (depth > 16) throw new ReviewBlocked('unavailable');
      for (const name of await fs.promises.readdir(dir)) {
        if (++entries > 100000) throw new ReviewBlocked('unavailable');
        if (name.startsWith('.')) continue;
        const file = path.join(dir, name);
        const stat = await fs.promises.lstat(file, { bigint: true });
        if (stat.isSymbolicLink()) continue;
        if (stat.isDirectory()) {
          if (area !== 'storage') await walk(file, depth + 1);
          continue;
        }
        if (!stat.isFile() || stat.nlink !== BigInt(1)) continue;
        total++;
        const id = digest(
          path.relative(root, file),
          stat.dev.toString(),
          stat.ino.toString(),
          stat.mtimeNs.toString(),
          stat.ctimeNs.toString(),
          stat.size.toString(),
        );
        if (referenced(names, refs.keys, name)) {
          count++;
          state.seen[id] = now;
          continue;
        }
        // Ambiguous names cannot safely be compared to the legacy URL parser.
        if (
          !/^[a-z0-9._-]+\.(mp4|mov|webm|png|jpe?g|webp|gif|svg|mp3|wav|m4a|aac|srt|edl|xml|aaf|glb)$/i.test(
            name,
          )
        )
          continue;
        if (area === 'storage' && !/^[a-f0-9]{16,64}\./i.test(name)) continue;
        const lastSeen = state.seen[id] ?? null,
          modified = Number(stat.mtimeMs);
        const eligibleAt = Math.max(lastSeen ?? 0, modified) + days * DAY;
        if (eligibleAt >= now || modified < 0 || !Number.isSafeInteger(Number(stat.size))) continue;
        rows.push({
          id,
          area,
          days,
          modified,
          eligibleAt,
          lastSeen,
          bytes: Number(stat.size),
          ext: path.extname(name).slice(1).toLowerCase(),
        });
        paths.set(id, file);
      }
    }
    await walk(base, 0);
    protectedCount += count;
    if (shouldRefuseSweep({ total, referenced: count }, area).refuse) {
      blocked.push(area);
      continue;
    }
    items.push(...rows);
  }
  items.sort((a, b) => a.eligibleAt - b.eligibleAt || a.id.localeCompare(b.id));
  return { items, paths, blocked, protectedCount, stamp: digest(items, blocked, protectedCount) };
}
// An interleaved writer on this connection changes total_changes(). Commits
// on other SQLite connections change data_version. Refuse a mixed snapshot.
export async function referenceVersion() {
  const driver = getDbDriver();
  if (driver.dialect !== 'sqlite') throw new ReviewBlocked('unsupported');
  const v = await driver.get<{ version: number; changes: number }>(
    'SELECT data_version AS version, total_changes() AS changes FROM pragma_data_version',
  );
  if (!v || !Number.isSafeInteger(v.changes) || !Number.isSafeInteger(v.version))
    throw new ReviewBlocked('unavailable');
  return digest(v.version, v.changes);
}
export type ReviewAction = { action: 'scan' } | { action: 'confirm'; token: string; id: string };
export async function reviewMedia(
  userId: string,
  action: ReviewAction,
  root = path.join(process.cwd(), 'data'),
  now = Date.now(),
) {
  const result = await withReview(root, async (state) => {
    const before = await referenceVersion();
    const current = await inventory(root, state, now, await collectStorageReferences());
    if ((await referenceVersion()) !== before) {
      state.plans = {};
      return null;
    }
    for (const [actor, plan] of Object.entries(state.plans))
      if (plan.until <= now || plan.stamp !== current.stamp) delete state.plans[actor];
    const key = digest(userId);
    if (action.action === 'scan') {
      const until = now + TTL;
      const token = digest(randomUUID(), userId);
      const owner = digest(key, token);
      state.plans[owner] = { stamp: current.stamp, until, chosen: [] };
      return {
        items: current.items,
        protectedCount: current.protectedCount,
        blocked: current.blocked,
        until,
        token,
      } satisfies MediaPlan;
    }
    const plan = state.plans[digest(key, action.token)];
    if (!plan || !current.items.some((i) => i.id === action.id)) return null;
    if (!plan.chosen.includes(action.id)) plan.chosen.push(action.id);
    return { id: action.id, until: plan.until };
  });
  if (!result) throw new ReviewBlocked('changed');
  return result;
}
