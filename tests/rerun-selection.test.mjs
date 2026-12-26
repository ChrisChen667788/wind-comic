import { it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';

it('rerun selects the last inserted board despite a later edit on the old row, without needing credentials for dry runs', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'rerun-boards-'));
  try {
    mkdirSync(join(cwd, 'data/storage/assets'), { recursive: true });
    const db = new Database(join(cwd, 'data/qfmj.db'));
    db.exec(`CREATE TABLE projects (id, user_id, title, script_data);
      CREATE TABLE project_assets (id,project_id,type,shot_number,created_at,updated_at,persistent_url);
      INSERT INTO projects VALUES ('p','owner','fixture','{"shots":[{"shotNumber":1}]}');
      INSERT INTO project_assets VALUES ('a','p','storyboard',1,'2025-01-01','2025-01-03','/api/serve-file?key=old');
      INSERT INTO project_assets VALUES ('b','p','storyboard',1,'2025-01-02','2025-01-02','/api/serve-file?key=new');
      INSERT INTO project_assets VALUES ('c','other','storyboard',1,'2026-01-01','2026-01-01','/api/serve-file?key=old');`);
    writeFileSync(join(cwd, 'data/storage/assets/new.png'), 'fixture');
    const run = () => execFileSync(process.execPath, [resolve('scripts/rerun-project.mjs'), 'p', '--only=boards', '--dry'],
      { cwd, encoding: 'utf8', env: { PATH: process.env.PATH } });
    try {
      expect(run()).toContain('跳过 1');
      db.exec("DELETE FROM project_assets WHERE id='b'");
      expect(run()).toContain('跳过 0');
    } finally { db.close(); }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}, 30000);
