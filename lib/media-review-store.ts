import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { shouldRefuseSweep } from './cleanup-guard';
import { collectStorageReferences, type StorageReferences } from './storage-references';
import { getDbDriver } from './db-driver';
import { isS3Mode } from './storage';
import { type HeldMedia, validId, type MediaCandidate, type MediaArea, type MediaPlan } from './media-review';

const DAY = 86400000;
const TTL = 15 * 60000;
const retention = { composed: 7, exports: 7, media: 14, storage: 30 } as const;
const digest = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
type State = {
  held: Record<string, number>;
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
  if (!info) return { version: 1, seen: {}, plans: {}, held: {} };
  if (!info.isFile() || info.nlink !== 1 || info.size > 32 * 1024 * 1024)
    throw new ReviewBlocked('unavailable');
  const s: State = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (s.version === 1 && !Object.hasOwn(s, 'held')) s.held = {};
  if (
    !s.held ||
    typeof s.held !== 'object' ||
    Array.isArray(s.held) ||
    !Object.entries(s.held).every(([k, v]) => validId(k) && Number.isSafeInteger(v) && v > 0) ||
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

function fileIdentity(root: string, file: string, stat: fs.BigIntStats) {
  return digest(
    path.relative(root, file),
    stat.dev.toString(),
    stat.ino.toString(),
    stat.mtimeNs.toString(),
    stat.ctimeNs.toString(),
    stat.size.toString(),
  );
}
export async function inventory(root: string, state: State, now: number, refs: StorageReferences) {
  const names = new Set([...refs.names].map((v) => v.toLowerCase()));
  const items: MediaCandidate[] = [],
    blocked: MediaArea[] = [];
  const held: HeldMedia[] = [];
  for (const [id, expiry] of Object.entries(state.held)) if (expiry <= now) delete state.held[id];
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
        const id = fileIdentity(root, file, stat);
        if (referenced(names, refs.keys, name)) {
          delete state.held[id];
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
        const ext = path.extname(name).slice(1).toLowerCase();
        if (state.held[id]) {
          held.push({ id, area, ext, bytes: Number(stat.size), releaseAt: state.held[id] });
          continue;
        }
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
  held.sort((a, b) => a.releaseAt - b.releaseAt || a.id.localeCompare(b.id));
  return { items, held, blocked, protectedCount, stamp: digest(items, held, blocked, protectedCount) };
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
export type ReviewAction =
  { action: 'scan' } | { action: 'confirm' | 'hold' | 'restore'; token: string; id: string };
export async function reviewMedia(
  userId: string,
  action: ReviewAction,
  root = path.join(process.cwd(), 'data'),
  now = Date.now(),
) {
  const result = await withReview(root, async (state) => {
    const before = await referenceVersion();
    const refs = await collectStorageReferences();
    let current = await inventory(root, state, now, refs);
    if ((await referenceVersion()) !== before) {
      state.plans = {};
      return null;
    }
    for (const [actor, plan] of Object.entries(state.plans))
      if (plan.until <= now || plan.stamp !== current.stamp) delete state.plans[actor];
    const key = digest(userId);
    function issue() {
      const until = now + TTL;
      const token = digest(randomUUID(), userId);
      const owner = digest(key, token);
      state.plans[owner] = { stamp: current.stamp, until, chosen: [] };
      return {
        items: current.items,
        held: current.held,
        protectedCount: current.protectedCount,
        blocked: current.blocked,
        until,
        token,
      } satisfies MediaPlan;
    }
    if (action.action === 'scan') return issue();
    const plan = state.plans[digest(key, action.token)];
    if (action.action === 'hold' || action.action === 'restore') {
      if (!plan) return null;
      if (action.action === 'hold') {
        if (!plan.chosen.includes(action.id) || !current.items.some((i) => i.id === action.id)) return null;
        state.held[action.id] = now + 7 * DAY;
      } else {
        if (!current.held.some((i) => i.id === action.id)) return null;
        delete state.held[action.id];
      }
      // Rotate the entire plan after a mutation. Never apply the old checkboxes
      // to a new set, and never move or unlink the original bytes.
      state.plans = {};
      current = await inventory(root, state, now, refs);
      if ((await referenceVersion()) !== before) throw new ReviewBlocked('changed');
      if (action.action === 'hold' && !current.held.some((i) => i.id === action.id))
        throw new ReviewBlocked('changed');
      return issue();
    }
    if (!plan || !current.items.some((i) => i.id === action.id)) return null;
    if (!plan.chosen.includes(action.id)) plan.chosen.push(action.id);
    return { id: action.id, until: plan.until };
  });
  if (!result) throw new ReviewBlocked('changed');
  return result;
}

// Hold is an editorial decision, never an access-control mechanism. On ambiguity
// keep the original playable via its existing signed path or content key.
let cached: { revision: string; held: State['held'] } | undefined;
let pending: Promise<StorageReferences> | undefined;
export async function mediaIsHeld(file: string, root = path.join(process.cwd(), 'data'), now = Date.now()) {
  try {
    const rel = path.relative(root, file);
    if (!['composed', 'exports', 'media', 'storage'].includes(rel.split(path.sep)[0])) return false;
    const journal = path.join(root, '.media-review', 'review.json');
    const st = fs.lstatSync(journal, { bigint: true, throwIfNoEntry: false });
    if (!st || !st.isFile() || st.nlink !== BigInt(1)) return false;
    checkLocal();
    const revision = fileIdentity(root, journal, st);
    if (cached?.revision !== revision) cached = { revision, held: load(journal).held };
    const stat = fs.lstatSync(file, { bigint: true });
    if (!stat.isFile() || stat.nlink !== BigInt(1)) return false;
    const id = fileIdentity(root, file, stat);
    if (!(cached.held[id] > now)) return false;
    // Only a held file incurs a reference check. Share concurrent range requests.
    const before = await referenceVersion();
    const refs = await (pending ??= collectStorageReferences().finally(() => {
      pending = undefined;
    }));
    if (before !== (await referenceVersion())) return false;
    return !referenced(new Set([...refs.names].map((v) => v.toLowerCase())), refs.keys, path.basename(file));
  } catch {
    return false;
  }
}
