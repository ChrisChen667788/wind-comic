import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import pg from 'pg';
import Database from 'better-sqlite3';
import { verifySnapshot, safeParent } from './backup-snapshot.mjs';
const run = promisify(execFile);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const fail = () => {
  throw Error('rehearsal');
};
const columns = {
  users: ['id', 'email', 'role', 'password_hash', 'budget_cap_cny', 'budget_hard_cap_cny'],
  projects: ['id', 'user_id', 'title', 'status'],
  cost_log: ['id', 'user_id', 'project_id', 'cost_cny'],
  budget_holds: ['id', 'user_id', 'amount_cny', 'expires_at'],
  project_assets: ['id', 'project_id', 'type', 'media_urls'],
};
const required = ['users', 'projects', 'project_assets'];
async function capture(query, dialect, base) {
  const snapshot = {};
  for (const [table, wanted] of Object.entries(columns)) {
    const fields = (
      await query(
        dialect === 'sqlite'
          ? 'PRAGMA table_info(' + table + ')'
          : "SELECT column_name AS name FROM information_schema.columns WHERE table_schema='public' AND table_name='" +
              table +
              "'",
      )
    ).map((r) => r.name);
    if (!fields.length) {
      if (required.includes(table) || base) fail();
      snapshot[table] = { fields: [], count: 0, digest: '' };
      continue;
    }
    const expect = base ? wanted : wanted.filter((n) => !n.startsWith('budget_'));
    if (!expect.every((n) => fields.includes(n))) fail();
    const selected = base?.[table]?.fields.length
      ? base[table].fields
      : wanted.filter((n) => fields.includes(n));
    const hash = createHash('sha256');
    let count = 0;
    let last;
    for (;;) {
      const batch = await query(
        'SELECT ' +
          selected.join(',') +
          ' FROM ' +
          table +
          (last === undefined ? '' : ' WHERE id > ' + (dialect === 'sqlite' ? '?' : '$1')) +
          ' ORDER BY id LIMIT 500',
        last === undefined ? [] : [last],
      );
      for (const row of batch) {
        if (typeof row.id !== 'string' || !row.id) fail();
        hash.update(JSON.stringify(selected.map((k) => row[k])) + '\n');
        count++;
        last = row.id;
      }
      if (batch.length < 500) break;
    }
    snapshot[table] = { fields: selected, count, digest: hash.digest('hex') };
  }
  return snapshot;
}
function compare(before, after) {
  return Object.keys(columns).every(
    (t) =>
      before[t].count === after[t].count &&
      (!before[t].fields.length || before[t].digest === after[t].digest),
  );
}
function cleanEnv(dir) {
  return {
    PATH: process.env.PATH,
    HOME: dir,
    TMPDIR: dir,
    SEED_DEMO_USER: '0',
    NEXT_TELEMETRY_DISABLED: '1',
    NODE_PATH: path.join(repo, 'node_modules'),
  };
}
function sqliteInspect(data, work) {
  const db = new Database(path.join(data, 'qfmj.db'), { readonly: true, fileMustExist: true });
  return (async () => {
    try {
      if (db.pragma('integrity_check', { simple: true }) !== 'ok') fail();
      return await work((sql, args = []) => db.prepare(sql).all(...args));
    } finally {
      db.close();
    }
  })();
}
async function withPg(tmp, archive, work) {
  if (process.platform === 'win32' || Buffer.byteLength(tmp) > 84) fail();
  const location = path.join(tmp, 'cluster');
  const env = cleanEnv(tmp);
  const cmd = (bin, args) => run(bin, args, { cwd: tmp, env, timeout: 180000, maxBuffer: 1024 * 1024 });
  // The cluster only has a private Unix socket. Never read a deployment connection.
  await cmd('initdb', [
    '-D',
    location,
    '--locale=C',
    '-E',
    'UTF8',
    '--auth-local=trust',
    '--auth-host=reject',
    '-U',
    'postgres',
  ]);
  const port = 57388;
  // pg_ctl passes server options through a shell. Supply no path via -o.
  env.PGPORT = String(port);
  const socket = tmp.replaceAll("'", "''");
  if (!/^[a-zA-Z0-9_./-]+$/.test(tmp)) fail();
  fs.appendFileSync(
    path.join(location, 'postgresql.conf'),
    "\nlisten_addresses = ''\nunix_socket_directories = '" + socket + "'\nunix_socket_permissions = 0700\n",
  );
  await cmd('pg_ctl', ['-D', location, '-l', path.join(tmp, 'postgres.log'), '-w', 'start']);
  try {
    await cmd('pg_restore', [
      '--no-owner',
      '--no-privileges',
      '--exit-on-error',
      '--no-password',
      '-h',
      tmp,
      '-U',
      'postgres',
      '-p',
      String(port),
      '-d',
      'postgres',
      archive,
    ]);
    const client = new pg.Client({
      host: tmp,
      user: 'postgres',
      database: 'postgres',
      port,
      ssl: false,
      connectionTimeoutMillis: 5000,
    });
    try {
      await client.connect();
      const query = async (sql, params) => (await client.query(sql, params)).rows;
      const url = 'postgresql://postgres@127.0.0.1:' + port + '/postgres?host=' + encodeURIComponent(tmp);
      await work((task) => task(query), url);
    } finally {
      await client.end();
    }
  } finally {
    await cmd('pg_ctl', ['-D', location, '-m', 'fast', '-w', 'stop']);
  }
}
export async function rehearse(folder, inspect) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'wc-drill-'));
  const result = { driver: 'unknown', stage: 'verify', passes: 0, ok: false };
  try {
    const saved = await verifySnapshot(folder, base);
    result.driver = saved.driver;
    result.stage = 'restore';
    const data = path.join(base, 'data');
    fs.renameSync(path.join(base, saved.directory), data);
    const sqlite = saved.driver === 'sqlite';
    async function drill(read, url) {
      result.stage = 'baseline';
      const before = await read((q) => capture(q, saved.driver));
      result.counts = Object.fromEntries(Object.entries(before).map(([k, v]) => [k, v.count]));
      const externalBefore = inspect
        ? await read((q) => inspect(q, data, saved.driver, 'before'))
        : undefined;
      for (let round = 1; round <= 2; round++) {
        result.stage = 'migrate';
        const env = cleanEnv(base);
        const args = ['--import', require.resolve('tsx')];
        if (sqlite) {
          args.push(
            '-e',
            `const db=require(process.argv[1]);if(db.dbUnavailable()||db.dbPath!==require('node:path').join(process.cwd(),'data','qfmj.db'))process.exit(1);db.db.close()`,
            path.join(repo, 'lib/db.ts'),
          );
        } else {
          env.DATABASE_URL = url;
          args.push(path.join(repo, 'scripts/pg-migrate.ts'));
        }
        await run(process.execPath, args, { cwd: base, env, timeout: 120000, maxBuffer: 1024 * 1024 });
        result.stage = 'compare';
        const after = await read((q) => capture(q, saved.driver, before));
        if (!compare(before, after)) fail();
        result.passes = round;
      }
      if (inspect)
        result.recovery = {
          before: externalBefore,
          after: await read((q) => inspect(q, data, saved.driver, 'after')),
        };
    }
    if (sqlite) await drill((task) => sqliteInspect(data, task));
    else await withPg(base, path.join(data, 'wind.pgdump'), drill);
    result.stage = 'complete';
    result.ok = true;
  } catch {
    // Driver and child process errors can contain account data, SQL, local paths or URLs.
    result.ok = false;
  } finally {
    if (fs.existsSync(path.join(base, 'cluster', 'postmaster.pid'))) {
      result.stage = 'cleanup';
      result.ok = false;
    } else fs.rmSync(base, { recursive: true, force: true });
  }
  return result;
}
const phases = {
  verify: '校验备份',
  restore: '隔离恢复',
  baseline: '读取原始记录',
  migrate: '运行迁移',
  compare: '核对升级前后数据',
  cleanup: '停止临时实例',
  complete: '核对完成',
};
export function drillPage(result) {
  const rows = {
    users: '账号',
    projects: '项目',
    project_assets: '项目素材',
    cost_log: '成本记录',
    budget_holds: '预算预留',
  };
  const cells = Object.entries(rows)
    .map(
      ([key, name]) =>
        '<div><dt>' +
        name +
        '</dt><dd>' +
        (Number.isSafeInteger(result.counts?.[key]) ? result.counts[key] : '未核对') +
        '</dd></div>',
    )
    .join('');
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'">
 <title>升级前演练</title><style>*{box-sizing:border-box}body{margin:0;color:#fbf7ee;background:#131416;font:16px/1.6 system-ui}main{margin:6vh auto;max-width:740px;padding:20px}h1{font-size:1.6em;color:${result.ok ? '#a5e5c1' : '#ffca84'}}dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(128px,1fr));gap:12px}div{padding:14px;background:#232529;border-radius:12px}dd{font-size:1.45em;margin:2px 0}p{color:#d5d6da}</style>
 <main>Wind Comic · 升级前演练<h1>${result.ok ? '两轮迁移均通过' : '未通过 · ' + (phases[result.stage] || '需要复核')}</h1>
 <p>${result.driver === 'sqlite' ? 'SQLite' : result.driver === 'postgres' ? 'PostgreSQL' : '数据库未确认'} 备份副本 · 升级前记录</p>
 <dl>${cells}</dl><p>${result.ok ? '升级前后的关键账号、项目、预算和素材记录一致。' : '保留当前部署。先检查备份完整性、临时空间与数据库工具。'}演练只处理隔离副本，设备、外部媒体和实际登录仍需单独验证。</p></main></html>`;
}
export function saveDrill(folder, output, result, html = drillPage(result)) {
  const dir = fs.mkdtempSync(path.join(safeParent(output, folder), 'wc-drill-result-'));
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(result), { mode: 0o600 });
  fs.writeFileSync(path.join(dir, 'report.html'), html, { mode: 0o600 });
  return path.basename(dir);
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const [folder, output, ...extra] = process.argv.slice(2);
  try {
    if (!folder || !output || extra.length) fail();
    const result = await rehearse(folder);
    console.log(
      JSON.stringify({ directory: saveDrill(folder, output, result), ok: result.ok, stage: result.stage }),
    );
    if (!result.ok) process.exitCode = 2;
  } catch {
    console.error('升级演练未完成。请提供可信备份目录及仓库外的报告目录。');
    process.exitCode = 1;
  }
}
