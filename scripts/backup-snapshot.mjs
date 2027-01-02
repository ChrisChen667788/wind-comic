import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import Database from 'better-sqlite3';
import pg from 'pg';

const run = promisify(execFile);
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const roots = ['composed', 'exports', 'media', 'storage/assets', 'covers', 'cutouts', 'fonts'];
const sqliteName = 'qfmj.db',
  pgName = 'wind.pgdump';
const maxItems = 100000;
const version = 'wc-snapshot-1';
class SnapshotError extends Error {}
function check(value, reason = 'invalid') {
  if (!value) throw new SnapshotError(reason);
}
function fileStat(file) {
  const stat = fs.lstatSync(file, { bigint: true });
  check(stat.isFile() && stat.nlink === 1n && stat.size <= BigInt(Number.MAX_SAFE_INTEGER), 'file');
  return stat;
}
function directory(file) {
  const stat = fs.lstatSync(file);
  check(stat.isDirectory() && !stat.isSymbolicLink(), 'directory');
  return fs.realpathSync(file);
}
export function safeParent(input, source) {
  const parent = directory(path.resolve(input));
  for (const disallowed of [directory(repository), ...(source ? [directory(source)] : [])]) {
    const relative = path.relative(disallowed, parent);
    check(
      relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative),
      'destination',
    );
  }
  for (let d = parent; ; d = path.dirname(d)) {
    check(!fs.existsSync(path.join(d, '.git')), 'destination');
    if (path.dirname(d) === d) break;
  }
  return parent;
}
function validName(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name !== '..' &&
    !name.startsWith('.') &&
    !/[\\/:\x00-\x1f]/.test(name)
  );
}
function inside(dir, name) {
  check(typeof name === 'string' && name.split('/').every(validName));
  const names = name.split('/');
  for (const component of names.slice(0, -1)) {
    dir = path.join(dir, component);
    directory(dir);
  }
  return path.join(dir, names.at(-1));
}
function tag(stat) {
  return [stat.dev, stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs].join('-');
}
async function inventory(data) {
  const rows = [];
  let dirs = 0;
  async function visit(rel) {
    check(++dirs <= 50000 && rel.split('/').length < 30, 'limit');
    const dir = path.join(data, rel);
    directory(dir);
    for (const name of await fs.promises.readdir(dir)) {
      if (name.startsWith('.wc-export-')) continue;
      check(validName(name), 'name');
      const sub = rel + '/' + name,
        file = path.join(data, sub);
      const stat = await fs.promises.lstat(file, { bigint: true });
      if (stat.isDirectory()) {
        await visit(sub);
        continue;
      }
      check(stat.isFile() && stat.nlink === 1n, 'file');
      check(rows.length < maxItems, 'limit');
      rows.push([sub, tag(stat)]);
    }
  }
  for (const area of roots) {
    let base = data;
    for (const part of area.split('/')) {
      base = path.join(base, part);
      if (!fs.lstatSync(base, { throwIfNoEntry: false })) break;
      directory(base);
    }
    if (fs.existsSync(base)) await visit(area);
  }
  return rows.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}
async function copyAndHash(file, target, expected) {
  const before = fileStat(file);
  if (expected) check(tag(before) === expected, 'changed');
  const input = fs.createReadStream(file, { flags: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW });
  const hash = createHash('sha256');
  if (target) {
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    input.on('data', (chunk) => hash.update(chunk));
    await pipeline(input, fs.createWriteStream(target, { flags: 'wx', mode: 0o600 }));
  } else {
    for await (const chunk of input) hash.update(chunk);
  }
  check(tag(before) === tag(fileStat(file)), 'changed');
  return { size: Number(before.size), sha256: hash.digest('hex') };
}

function checkDb(db) {
  check(db.pragma('quick_check', { simple: true }) === 'ok', 'database');
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('projects','users','project_assets')",
    )
    .all();
  check(tables.length === 3, 'database');
}
async function sqliteBackup(source, to) {
  const before = tag(fileStat(source));
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    await db.backup(to);
  } finally {
    db.close();
  }
  // The WAL and base database can legitimately change while SQLite backs up.
  check(
    before.split('-').slice(0, 2).join('-') === tag(fileStat(source)).split('-').slice(0, 2).join('-'),
    'changed',
  );
  fs.chmodSync(to, 0o600);
  const restored = new Database(to, { fileMustExist: true });
  try {
    restored.pragma('journal_mode = DELETE');
    checkDb(restored);
  } finally {
    restored.close();
  }
}
async function postgresBackup(to) {
  const url = process.env.DATABASE_URL;
  check(url, 'postgres');
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10000 });
  try {
    await client.connect();
    const p = client.connectionParameters;
    check(p.host && p.database && p.user, 'postgres');
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const r = await client.query(
      "SELECT pg_export_snapshot() AS snapshot, to_regclass('projects') AS projects, to_regclass('users') AS users, to_regclass('project_assets') AS assets",
    );
    const row = r.rows[0];
    check(row.projects && row.users && row.assets && /^[0-9A-F-]+$/i.test(row.snapshot), 'postgres');
    // Never put a connection URL or password in a process argument or report.
    const env = {
      PATH: process.env.PATH,
      PGUSER: p.user,
      PGHOST: p.host,
      PGPORT: String(p.port),
      PGDATABASE: p.database,
      PGCONNECT_TIMEOUT: '10',
      PGSSLMODE: p.ssl ? 'verify-full' : 'disable',
    };
    if (p.password) env.PGPASSWORD = p.password;
    await run(
      'pg_dump',
      [
        '--no-password',
        '--format=custom',
        '--no-owner',
        '--no-privileges',
        '--snapshot=' + row.snapshot,
        '--file',
        to,
      ],
      { env, timeout: 3600000 },
    );
    await client.query('COMMIT');
    fs.chmodSync(to, 0o600);
    check(fileStat(to).size > 0n, 'postgres');
  } finally {
    await client.end().catch(() => {});
  }
}
const sha = (value) => createHash('sha256').update(value).digest('hex');
function report(manifest) {
  const count = manifest.files.length - 1;
  const size = manifest.files.reduce((a, b) => a + b.size, 0);
  return { format: version, driver: manifest.driver, start: manifest.start, end: manifest.end, count, size };
}
export function reportHtml(manifest) {
  const m = report(manifest);
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';base-uri 'none'">
<title>本地备份结果 · Wind Comic</title><style>
*{box-sizing:border-box}body{margin:0;background:#141516;color:#f7f5ef;font:16px/1.65 system-ui}
main{max-width:700px;margin:5vh auto;padding:clamp(16px,5vw,44px)}
header{border-bottom:1px solid #46464b;padding-bottom:1em;color:#f6cf7f;letter-spacing:.1em}
h1{margin:.9em 0;font-size:1.75em}dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px}
dl div{background:#222427;padding:16px;border-radius:12px}dt,p{color:#cccfd4}dd{margin:0;font-weight:650;font-size:1.35em;color:#fff}
section{border-left:3px solid #99c6b4;margin-top:1.6em;padding-left:1em}code{color:#f6cf7f}
</style><main><header>Wind Comic · 数据维护</header><h1>本地备份已核对</h1>
<dl><div><dt>数据库</dt><dd>${m.driver === 'sqlite' ? 'SQLite' : 'PostgreSQL'}</dd></div><div><dt>媒体文件</dt><dd>${m.count} 项</dd></div><div><dt>合计</dt><dd>${Math.ceil(m.size / 1048576)} MiB</dd></div></dl>
<p>完成于 ${new Date(m.end).toISOString().slice(0, 19).replace('T', ' ')} UTC</p>
<section><strong>备份时通过文件校验</strong><p>已核对数据库副本和本地媒体摘要。将备份移到另一台设备后，请重新运行 <code>backup:local</code> 校验，再在隔离环境恢复。</p></section>
<p>不含远程对象、环境变量或服务配置。备份目录含私有数据，切勿上传开源仓库。</p></main></html>`;
}

async function checkFiles(root, manifest, out) {
  const wanted = manifest.driver === 'sqlite' ? sqliteName : pgName;
  check(
    manifest.format === version &&
      ['sqlite', 'postgres'].includes(manifest.driver) &&
      Number.isSafeInteger(manifest.start) &&
      Number.isSafeInteger(manifest.end) &&
      manifest.end >= manifest.start &&
      Array.isArray(manifest.files) &&
      manifest.files.length <= maxItems + 1 &&
      manifest.files[0]?.name === wanted,
  );
  const unique = new Set();
  for (const row of manifest.files) {
    const name = row.name;
    check(
      typeof name === 'string' &&
        (name === wanted || roots.some((area) => name.startsWith(area + '/'))) &&
        !unique.has(name),
    );
    unique.add(name);
    const file = inside(root, name);
    const value = await copyAndHash(file, out ? path.join(out, name) : null);
    check(row.sha256 === value.sha256 && row.size === value.size, 'checksum');
  }
}
export async function verifySnapshot(folder, outParent) {
  const root = directory(folder);
  const index = path.join(root, 'manifest.json');
  check(fileStat(index).size <= 64n * 1024n * 1024n);
  const data = await fs.promises.readFile(index);
  const receipt = path.join(root, 'manifest.sha256');
  check(fileStat(receipt).size === 64n && sha(data) === fs.readFileSync(receipt, 'utf8'), 'checksum');
  const manifest = JSON.parse(data);
  const parent = outParent ? safeParent(outParent, root) : null;
  const out = parent ? fs.mkdtempSync(path.join(parent, '.wc-check-')) : null;
  try {
    await checkFiles(root, manifest, out);
    if (out) {
      await checkFiles(out, manifest);
      const stage = path.join(parent, 'wc-restore-' + randomUUID());
      fs.renameSync(out, stage);
      return { ...report(manifest), directory: path.basename(stage) };
    }
    return report(manifest);
  } catch (e) {
    if (out) fs.rmSync(out, { recursive: true, force: true });
    throw e;
  }
}
export async function createSnapshot(
  parent,
  { source = path.join(process.cwd(), 'data'), between, attempts = 3 } = {},
) {
  check((process.env.STORAGE_DRIVER || 'local') === 'local', 'external');
  const engine = (process.env.DB_DRIVER || 'sqlite').toLowerCase();
  check(['sqlite', 'pg', 'postgres'].includes(engine), 'database');
  const sqlite = engine === 'sqlite',
    driver = sqlite ? 'sqlite' : 'postgres',
    dbName = sqlite ? sqliteName : pgName;
  const data = directory(source);
  parent = safeParent(parent, data);
  for (let retry = 0; retry < attempts; retry++) {
    const temp = fs.mkdtempSync(path.join(parent, '.wc-partial-'));
    try {
      const start = Date.now();
      const initial = await inventory(data);
      const files = [];
      for (const [name, stamp] of initial) {
        const record = await copyAndHash(inside(data, name), path.join(temp, name), stamp);
        files.push({ name, ...record });
      }
      if (between) await between(retry);
      const db = path.join(temp, dbName);
      if (sqlite) await sqliteBackup(path.join(data, dbName), db);
      else await postgresBackup(db);
      const end = Date.now();
      check(JSON.stringify(initial) === JSON.stringify(await inventory(data)), 'changed');
      files.unshift({ name: dbName, ...(await copyAndHash(db)) });
      const manifest = { format: version, driver, start, end, files };
      await checkFiles(temp, manifest);
      const body = JSON.stringify(manifest);
      check(Buffer.byteLength(body) <= 64 * 1024 * 1024, 'limit');
      const write = (file, text) =>
        fs.writeFileSync(path.join(temp, file), text, { mode: 0o600, flag: 'wx' });
      write('manifest.json', body);
      write('manifest.sha256', sha(body));
      write('report.html', reportHtml(manifest));
      const name = 'wc-snapshot-' + randomUUID();
      fs.renameSync(temp, path.join(parent, name));
      return { ...report(manifest), directory: name, retries: retry };
    } catch (e) {
      fs.rmSync(temp, { recursive: true, force: true });
      if (retry + 1 >= attempts || !(e.message === 'changed' || e.code === 'ENOENT')) throw e;
    }
  }
  throw new SnapshotError('changed');
}
const messages = {
  changed: '媒体持续变化，请暂停写入后重试。',
  destination: '请使用已存在的独立备份目录，放在 Git 仓库和源目录之外。',
  external: '远程存储须单独备份，已停止。',
  postgres: '请检查 PostgreSQL 连接、表和匹配的 pg_dump。',
  checksum: '文件校验失败，禁止恢复。',
  file: '请检查数据文件是否为普通文件。',
};
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [action, input, output, ...extra] = process.argv.slice(2);
  try {
    check(
      input &&
        !extra.length &&
        ((['create', 'verify'].includes(action) && !output) || (action === 'stage' && output)),
      'usage',
    );
    const summary = action === 'create' ? await createSnapshot(input) : await verifySnapshot(input, output);
    console.log(JSON.stringify(summary));
  } catch (e) {
    const msg =
      e instanceof SnapshotError && Object.hasOwn(messages, e.message)
        ? messages[e.message]
        : '操作未完成。请核对数据库、工具、权限和备份路径。';
    console.error(
      e.message === 'usage'
        ? '用法 npm run backup:local -- create <目录> 或 verify <备份> 或 stage <备份> <目录>'
        : msg,
    );
    process.exitCode = 1;
  }
}
