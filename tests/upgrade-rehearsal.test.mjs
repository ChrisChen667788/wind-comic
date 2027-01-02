import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { createSnapshot, verifySnapshot } from '../scripts/backup-snapshot.mjs';
import { rehearse, saveDrill } from '../scripts/upgrade-rehearsal.mjs';

let base, source, out, live, db;
beforeEach(() => {
  vi.stubEnv('STORAGE_DRIVER', 'local');
  vi.stubEnv('DB_DRIVER', 'sqlite');
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'wc-upgrade-test-'));
  source = path.join(base, 'data');
  out = path.join(base, 'receipts');
  fs.mkdirSync(out);
  execFileSync(
    process.execPath,
    [
      '--import',
      createRequire(import.meta.url).resolve('tsx'),
      '-e',
      'require(process.argv[1]).db.close()',
      path.resolve('lib/db.ts'),
    ],
    { cwd: base, env: { PATH: process.env.PATH, SEED_DEMO_USER: '0' } },
  );
  live = path.join(source, 'qfmj.db');
  db = new Database(live);
  db.exec(
    "INSERT INTO users(id,email,password_hash,name,role,budget_cap_cny,created_at) VALUES('u','fixture@example.invalid','private-hash','test','admin',7,'prior');INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES('p','u','private-title','draft','prior','prior');INSERT INTO budget_holds(id,user_id,amount_cny,expires_at) VALUES('r','u',2,'expiry');INSERT INTO cost_log(id,user_id,engine,resolution,cost_cny,created_at) VALUES('cost','u','fixture','large',4,'earlier')",
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  db.close();
  fs.rmSync(base, { recursive: true, force: true });
});
async function prepare() {
  const receipt = await createSnapshot(out, { source });
  return path.join(out, receipt.directory);
}
it('补齐历史列，重复迁移两次，记录计数且不泄露账号、预算值和路径', async () => {
  db.exec('ALTER TABLE users DROP COLUMN budget_hard_cap_cny');
  const snap = await prepare();
  db.exec('UPDATE users SET budget_cap_cny=14');
  const result = await rehearse(snap);
  expect(result).toEqual({
    driver: 'sqlite',
    stage: 'complete',
    ok: true,
    passes: 2,
    counts: { users: 1, projects: 1, cost_log: 1, budget_holds: 1, project_assets: 0 },
  });
  expect(db.prepare('SELECT budget_cap_cny AS cap FROM users').get().cap).toBe(14);
  expect(db.pragma('table_info(users)').some((c) => c.name === 'budget_hard_cap_cny')).toBe(false);
  const dir = saveDrill(snap, out, result);
  for (const f of ['result.json', 'report.html']) {
    const text = fs.readFileSync(path.join(out, dir, f), 'utf8');
    expect(text).not.toMatch(/private-title|private-hash|example\.invalid|budget_cap|password|\.db|<script/i);
    expect(text).not.toContain(base);
  }
  expect((await verifySnapshot(snap)).driver).toBe('sqlite');
}, 40000);
it('缺少关键字段则停止，库和副本保持原样', async () => {
  db.exec('ALTER TABLE users RENAME COLUMN password_hash TO legacy_hash');
  const snap = await prepare();
  const result = await rehearse(snap);
  expect(result).toMatchObject({ ok: false, stage: 'baseline', passes: 0 });
  expect(db.prepare('SELECT legacy_hash FROM users').get().legacy_hash).toBe('private-hash');
  expect((await verifySnapshot(snap)).driver).toBe('sqlite');
}, 30000);
it('迁移中的外部错误不回显，也不写源库', async () => {
  const snap = await prepare();
  const old = fs.readFileSync(live);
  fs.writeFileSync(path.join(snap, 'manifest.sha256'), 'x'.repeat(64));
  expect(await rehearse(snap)).toEqual({ driver: 'unknown', stage: 'verify', passes: 0, ok: false });
  expect(fs.readFileSync(live)).toEqual(old);
}, 30000);
