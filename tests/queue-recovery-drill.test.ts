import { it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';

const script = resolve('scripts/queue-recovery-drill.cjs');
it('restarts four interrupted workers without accessing the invoking directory or leaking fixture records', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'wind-caller-'));
  try {
    mkdirSync(join(cwd, 'data'));
    const existing = join(cwd, 'data/qfmj.db');
    writeFileSync(existing, 'unrelated work');
    const out = spawnSync(process.execPath, [script, '--json'], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, DB_DRIVER: 'pg', DATABASE_URL: 'disabled' },
    });
    expect(out.status, out.stderr).toBe(0);
    const summary = JSON.parse(out.stdout);
    expect(summary.offline).toBe(true);
    expect(summary.rows).toEqual(
      ['accepted', 'result', 'stored', 'billed'].map((stage) => ({
        stage,
        manual: stage === 'accepted',
        orders: 1,
        assets: 1,
        entries: 1,
        fixtureCny: 0.25,
        contentMatched: true,
      })),
    );
    expect(out.stdout).not.toMatch(/fixture\.invalid|@example|wind-queue-drill-/);
    expect(readFileSync(existing, 'utf8')).toBe('unrelated work');
    expect(readdirSync(cwd)).toEqual(['data']);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 120_000);
it('rejects unexpected arguments including custom paths', () => {
  const out = spawnSync(process.execPath, [script, '--db', 'unrelated.db'], { encoding: 'utf8' });
  expect(out.status).toBe(1);
  expect(out.stderr).toContain('Use --text, --json or --html');
});
it('withholds reconciliation if the simulated provider delivers a different file', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'wind-queue-drill-'));
  try {
    const nonce = randomUUID();
    writeFileSync(join(cwd, 'marker'), nonce);
    const req = createRequire(resolve('package.json'));
    const run = (action: string) =>
      spawnSync(
        process.execPath,
        ['--import', pathToFileURL(req.resolve('tsx')).href, script, '--worker', action, 'result'],
        {
          cwd,
          encoding: 'utf8',
          env: {
            PATH: process.env.PATH,
            SystemRoot: process.env.SystemRoot,
            TMPDIR: process.env.TMPDIR,
            TMP: process.env.TMP,
            TEMP: process.env.TEMP,
            DB_DRIVER: 'sqlite',
            SEED_DEMO_USER: '0',
            MOCK_ENGINES: '1',
            DRILL_NONCE: nonce,
            TSX_TSCONFIG_PATH: resolve('tsconfig.json'),
          },
        },
      );
    const stop = run('interrupt');
    expect(stop.status, stop.stderr).toBe(73);
    writeFileSync(join(cwd, 'source'), 'mismatch');
    const resume = run('recover');
    expect(resume.status).toBe(1);
    expect(resume.stderr).toContain('AssertionError');
    const db = new Database(join(cwd, 'data/qfmj.db'), { readonly: true });
    try {
      expect(db.prepare('SELECT COUNT(*) as n FROM project_assets').get()).toEqual({ n: 0 });
      expect(db.prepare('SELECT COUNT(*) as n FROM cost_log').get()).toEqual({ n: 0 });
      expect(db.prepare('SELECT status FROM project_video_submissions').get()).toEqual({
        status: 'finished',
      });
    } finally {
      db.close();
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 60_000);
