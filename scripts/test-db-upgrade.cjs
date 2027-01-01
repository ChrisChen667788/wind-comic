// Only reads code from the verified baseline and writes to a new temporary directory.
// A shallow checkout must fetch the baseline commit first.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const baseline = 'b2b5ce8357d2be9200381b6733bbd33a6d11402d'; // v13.35.0

function historical(file) {
  return execFileSync('git', ['show', baseline + ':' + file], { cwd: root, encoding: 'utf8' });
}

const oldJob = "SELECT state,short_job,notice_read_at FROM pipeline_jobs WHERE id='old-queue-job'";
const fixture = [
  "INSERT INTO pipeline_jobs(id,user_id,project_id,state,created_at,updated_at) VALUES ('old-queue-job','upgrade-user','upgrade-project','queued','2026-01-01','2026-01-01')",
  "INSERT INTO users(id,email,password_hash,name,role,budget_cap_cny,created_at) VALUES ('upgrade-user','upgrade@example.invalid','x','fixture','creator',12,'2026-01-01')",
  "INSERT INTO character_library(id,user_id,name,appearance,created_at,updated_at) VALUES ('upgrade-role','upgrade-user','雨','直发','2026-01-01','2026-01-01')",
  "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES ('upgrade-project','upgrade-user','夜市','completed','2026-01-01','2026-01-02')",
  "INSERT INTO cost_log(id,user_id,project_id,engine,resolution,cost_cny,created_at) VALUES ('upgrade-event','upgrade-user','upgrade-project','video','720p',1.25,'2026-01-02')",
  `INSERT INTO stage_models(id,user_id,category,grade,name,tags,file_url,file_key,size_bytes,triangles,width_m,height_m,depth_m,created_at,updated_at)
    VALUES ('upgrade-prop','upgrade-user','prop','white','灯笼','["节日"]','/fixture.glb','fixture.glb',50,8,1,1.75,1,'2026-01-01','2026-01-02')`,
];
const join = `SELECT u.budget_cap_cny, p.title, c.cost_cny, m.name, m.tags, m.height_m FROM users u
  JOIN projects p ON u.id=p.user_id JOIN cost_log c ON p.id=c.project_id AND c.user_id=u.id
  JOIN stage_models m ON m.user_id=u.id WHERE u.id='upgrade-user'`;
function verifyRows(rows) {
  assert.deepEqual(rows, [{ budget_cap_cny: 12, title: '夜市', cost_cny: 1.25, name: '灯笼', tags: '["节日"]', height_m: 1.75 }]);
}
const newTables = ['project_frame_notes', 'project_screenings', 'job_notice_preferences', 'project_video_controls', 'project_video_submissions', 'project_board_locks', 'project_asset_rights', 'project_brand_kits', 'project_fact_sheets', 'project_product_views', 'project_client_versions', 'project_production_sources', 'series_pilots', 'series_caption_styles', 'series_looks', 'series_facts', 'budget_holds', 'stage_model_jobs', 'stage_model_credit_events', 'handoff_imports', 'project_media_index'];
// Previous receipt-only schema: a pending task must survive the cost column upgrade.
const oldReceipts = [
  'CREATE TABLE project_video_submissions(id TEXT PRIMARY KEY, run_digest TEXT NOT NULL, project_id TEXT NOT NULL, shot_number INTEGER NOT NULL, provider TEXT NOT NULL, status TEXT NOT NULL, submitted_at TEXT NOT NULL, accepted_at TEXT, receipt_digest TEXT, updated_at TEXT NOT NULL)',
  "INSERT INTO project_video_submissions VALUES ('prior','run','upgrade-project',1,'fixture','uncertain','2026-01-01',NULL,'digest','2026-01-01')",
];
const priorReceipt = "SELECT status,receipt_digest,cost_evidence,estimate_cny,cancellation FROM project_video_submissions WHERE id='prior'";
const expectedReceipt = {status:'uncertain',receipt_digest:'digest',cost_evidence:null,estimate_cny:null,cancellation:null};
function sqlite() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'wind-upgrade-'));
  const data = path.join(temp, 'data');
  fs.mkdirSync(data);
  try {
    for (const name of ['db.ts', 'server-misconfig.ts']) {
      fs.writeFileSync(path.join(temp, name), historical('lib/' + name));
    }
    const init = (file) => execFileSync(process.execPath, ['--import', require.resolve('tsx'), '-e',
      `const { db, dbPath } = require(process.argv[1]);
       require('node:assert/strict').equal(dbPath, require('node:path').join(process.cwd(),'data','qfmj.db'));
       db.close();`, file], {
      cwd: temp, env: { PATH: process.env.PATH, NODE_PATH: path.join(root, 'node_modules'), SEED_DEMO_USER: '0' },
      stdio: 'pipe', timeout: 30000,
    });
    const Database = require('better-sqlite3');
    const file = path.join(data, 'qfmj.db');
    const backup = path.join(temp, 'before.sqlite');
    const using = (name, work) => {
      const db = new Database(name, { fileMustExist: true });
      try {
        assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
        work(db);
      } finally { db.close(); }
    };
    init(path.join(temp, 'db.ts'));
    using(file, db => {
      for (const sql of fixture) db.prepare(sql).run();
      verifyRows(db.prepare(join).all());
      db.prepare("INSERT INTO project_review_status(project_id,status,updated_at) VALUES ('upgrade-project','draft','prior')").run();
      for (const table of newTables) assert.equal(db.prepare('SELECT name FROM sqlite_master WHERE name=?').get(table), undefined);
      db.prepare('VACUUM INTO ?').run(backup);
      for (const sql of oldReceipts) db.exec(sql);
    });
    for (const step of ['upgrade', 'repeat', 'restore']) {
      if (step === 'restore') fs.copyFileSync(backup, file);
      init(path.join(root, 'lib/db.ts'));
      using(file, db => {
        verifyRows(db.prepare(join).all());
        assert.deepEqual(db.prepare("SELECT status,film_receipt,tracks_round,track_art,track_sound,track_direction FROM project_review_status WHERE project_id='upgrade-project'").get(),{status:'draft',film_receipt:null,tracks_round:null,track_art:null,track_sound:null,track_direction:null});
        assert.deepEqual(db.prepare(oldJob).get(), {state:'queued',short_job:0,notice_read_at:null});
        assert.equal(db.prepare("SELECT model_group FROM stage_models WHERE id='upgrade-prop'").get().model_group,'');
        assert.deepEqual(db.prepare("SELECT appearance,editions,aliases FROM character_library WHERE id='upgrade-role'").get(), {appearance:'直发', editions:null, aliases:null});
        for (const name of newTables) {
          if (name==='project_video_submissions' && step!=='restore') assert.deepEqual(db.prepare(priorReceipt).get(),expectedReceipt);
          else assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ' + name).get().n, 0);
        }
        assert.equal(db.prepare("SELECT recap_review FROM projects WHERE id='upgrade-project'").get().recap_review, null);
        assert.equal(db.prepare("SELECT video_migration FROM projects WHERE id='upgrade-project'").get().video_migration, null);
      });
      console.log('OK SQLite ' + step);
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

// Called only by pg-test-routes, after it confirms an isolated local search path.
async function pgUpgrade(db, migrate) {
  const schema = (await db.get('SELECT current_schema() AS name')).name;
  assert.match(schema, /^wc_test_[a-f0-9]{32}$/);
  assert.equal(schema, process.env.TEST_SCHEMA);
  await migrate(historical('db/schema.pg.sql'));
  for (const name of newTables) assert.equal((await db.get('SELECT to_regclass(?) AS t', [name])).t, null);
  for (const sql of fixture) await db.run(sql);
  verifyRows(await db.query(join));
  for (const sql of oldReceipts) await db.run(sql);
  for (let i = 0; i < 2; i++) {
    await migrate(require('../lib/db-schema-export.ts').buildPgMigrationDdl());
    verifyRows(await db.query(join));
    assert.deepEqual(await db.get(oldJob), {state:'queued',short_job:0,notice_read_at:null});
    assert.equal((await db.get("SELECT model_group FROM stage_models WHERE id='upgrade-prop'")).model_group,'');
    assert.deepEqual(await db.get("SELECT appearance,editions,aliases FROM character_library WHERE id='upgrade-role'"), {appearance:'直发', editions:null, aliases:null});
    for (const name of newTables) {
      if (name==='project_video_submissions') assert.deepEqual(await db.get(priorReceipt),expectedReceipt);
      else assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM ' + name)).n), 0);
    }
    assert.equal((await db.get("SELECT recap_review FROM projects WHERE id='upgrade-project'")).recap_review, null);
    assert.equal((await db.get("SELECT video_migration FROM projects WHERE id='upgrade-project'")).video_migration, null);
  }
  await db.run("DELETE FROM project_video_submissions WHERE id='prior'");
  // An upgrade with existing accounts must not provision a new demo login.
  await require('../lib/pg-demo.ts').seedPgDemo();
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM users')).n), 1);
  verifyRows(await db.query(join));
  // The existing route suite starts with the empty-account bootstrap path.
  for (const table of ['pipeline_jobs', 'character_library', 'stage_models', 'cost_log', 'projects']) {
    await db.run("DELETE FROM " + table + " WHERE user_id = 'upgrade-user'");
  }
  await db.run("DELETE FROM users WHERE id = 'upgrade-user'");
  console.log('OK PG upgrade and repeat with prior users, projects, cost and model records');
}

module.exports = { pgUpgrade };
if (require.main === module) sqlite();
