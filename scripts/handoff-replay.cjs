// Offline exchange acceptance. Run only against a disposable local PostgreSQL test database.
// Each worker gets its own working directory, SQLite connection, storage root and test user.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fork, execFileSync } = require('node:child_process');
const { randomUUID, createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const { Client } = require('pg');

function testDatabase(value) {
  const url = new URL(value);
  assert(['postgres:', 'postgresql:'].includes(url.protocol));
  assert(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  assert(/^\/[a-z0-9_]+_test$/.test(url.pathname));
  assert(!url.hash);
  // pg permits connection parameters to override the host. Only accept one local Unix socket.
  const keys = [...url.searchParams.keys()];
  if (keys.length) {
    assert.deepEqual(keys, ['host']);
    const socket = url.searchParams.get('host');
    assert(socket.startsWith('/') && !socket.startsWith('//') && !socket.includes('\0'));
  }
  return url;
}
// Each worker serves exactly one request.
let checkpoint = 'temporary workspace';
async function inSchema(run) {
  checkpoint = 'test database connection';
  const url = testDatabase(process.env.PG_TEST_URL);
  const dbAdmin = new Client({ connectionString: url.toString(), connectionTimeoutMillis: 8000 });
  const schema = 'wc_replay_' + randomUUID().replace(/-/g, '');
  await dbAdmin.connect();
  try {
    assert.equal((await dbAdmin.query('SELECT current_database() AS db')).rows[0].db, url.pathname.slice(1));
    checkpoint = 'isolated schema';
    await dbAdmin.query('CREATE SCHEMA ' + schema);
    try {
      url.searchParams.set('options', '-c search_path=' + schema);
      process.env.DATABASE_URL = url.toString();
      const db = require('../lib/db-driver.ts').getDbDriver();
      assert.equal((await db.get('SELECT current_schema() AS n')).n, schema);
      checkpoint = 'table preparation';
      const ddl = require('../lib/db-schema-export.ts').buildPgMigrationDdl();
      for (const stmt of ddl
        .split(';')
        .map((s) => s.replace(/--[^\n]*/g, '').trim())
        .filter(Boolean))
        await db.run(stmt);
      return await run();
    } finally {
      const previous = checkpoint;
      checkpoint = 'schema cleanup';
      await dbAdmin.query('DROP SCHEMA ' + schema + ' CASCADE');
      checkpoint = previous;
    }
  } finally {
    await dbAdmin.end();
  }
}
const shots = [
  { shotNumber: 2, dialogue: '车站到了。', duration: 1.5 },
  { shotNumber: 1, dialogue: '明天见。', duration: 2 },
];
function frames(file) {
  const { resolveFFmpegPath } = require('../lib/ffmpeg-bin.ts');
  const data = execFileSync(
    resolveFFmpegPath(),
    [
      '-nostdin',
      '-v',
      'error',
      '-xerror',
      '-i',
      file,
      '-an',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { timeout: 15000, maxBuffer: 4 * 1024 * 1024 },
  );
  assert.equal(data.length, 144 * 96 * 3 * 12);
  return createHash('sha256').update(data).digest('hex');
}
async function replay(stage, zip) {
  const db = require('../lib/db-driver.ts').getDbDriver();
  const { createProject } = require('../lib/repos/project-repo.ts');
  const { createAsset, listProjectAssets } = require('../lib/repos/asset-repo.ts');
  const { applyTrackEdits, computeTracks } = require('../lib/timeline-tracks.ts');
  const { serveFilePathUrl } = require('../lib/serve-file-sign.ts');
  const { serveFileToLocalPath } = require('../lib/first-frame.ts');
  const { buildHandoff } = require('../lib/project-handoff.ts');
  const { restoreHandoff } = require('../lib/handoff-restore.ts');
  const { checkHandoff } = require('../lib/handoff-check.ts');
  const { resolveFFmpegPath } = require('../lib/ffmpeg-bin.ts');
  checkpoint = 'test user';
  const user = randomUUID();
  await db.run(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','fixture','member',?)",
    [user, user + '@example.invalid', new Date().toISOString()],
  );
  let id;
  if (stage === 'source') {
    checkpoint = 'source project';
    id = (await createProject({ userId: user, title: '跨库交接样例' })).id;
    await createAsset({ projectId: id, type: 'script', name: '剧本', data: { title: '站台', shots } });
    await applyTrackEdits(id, [
      {
        trackType: 'subtitle',
        segmentKey: 'subtitle-shot-2',
        customText: '到站了。',
        startOffsetSec: 0.25,
        durationOverrideSec: 1,
      },
      { trackType: 'subtitle', segmentKey: 'subtitle-shot-1', muted: true },
    ]);
    const folder = path.resolve('data', 'media');
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, 'sample.mp4');
    checkpoint = 'sample video';
    execFileSync(
      resolveFFmpegPath(),
      [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=144x96:duration=1:rate=12',
        '-an',
        '-pix_fmt',
        'yuv420p',
        '-c:v',
        'libx264',
        file,
      ],
      { timeout: 15000 },
    );
    for (const shot of shots)
      await createAsset({
        projectId: id,
        type: 'video',
        name: '样片',
        shotNumber: shot.shotNumber,
        mediaUrls: [serveFilePathUrl(file)],
      });
  } else {
    checkpoint = 'package restore';
    const restored = await restoreHandoff(zip, user);
    assert.equal(restored.files, 1);
    assert.equal(restored.missing, 0);
    id = restored.projectId;
  }
  checkpoint = 'shot order and dialogue';
  const assets = await listProjectAssets(id);
  const script = JSON.parse(assets.find((r) => r.type === 'script').data);
  assert.deepEqual(
    script.shots.map(({ shotNumber, dialogue, duration }) => ({ shotNumber, dialogue, duration })),
    shots,
  );
  checkpoint = 'subtitle timing and mute';
  const timeline = await computeTracks(id, script);
  assert.deepEqual(
    timeline.subtitle.map((s) => [s.label, s.startSec, s.durationSec, s.muted]),
    [
      ['到站了。', 0.25, 1, false],
      ['明天见。', 1.5, 2, true],
    ],
  );
  checkpoint = 'shared media references';
  const clips = assets.filter((r) => r.type === 'video');
  assert.deepEqual(clips.map((r) => r.shot_number).sort(), [1, 2]);
  const urls = clips.map((r) => r.persistent_url || JSON.parse(r.media_urls)[0]);
  assert.equal(urls[0], urls[1]);
  const file = serveFileToLocalPath(urls[0]);
  assert(file && fs.realpathSync(file).startsWith(process.cwd() + path.sep));
  checkpoint = 'frame decoding';
  const frameHash = frames(file);
  checkpoint = 'package export';
  const built = await buildHandoff(id, assets, true, undefined, true);
  checkpoint = 'exported package contents';
  const { index, files } = await checkHandoff(built.zip);
  assert.equal(index.version, 2);
  assert.equal(index.subtitleEdits.length, 2);
  assert.equal(index.media.length, 2);
  assert.equal(files.size, 1);
  assert(index.media.every((r) => r.state === 'ready'));
  return { frameHash, zip: built.zip };
}
async function worker(stage, zip) {
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wind-replay-')));
  const cwd = process.cwd();
  try {
    process.chdir(temp);
    process.env.JWT_SECRET = randomUUID() + randomUUID();
    const run = () => replay(stage, zip);
    return stage === 'bridge' ? await inSchema(run) : await run();
  } finally {
    process.chdir(cwd);
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
function run(stage, zip) {
  return new Promise((resolve, reject) => {
    // Do not inherit application storage, API keys, production database URLs, or local .env files.
    const env = {
      PATH: process.env.PATH,
      DB_DRIVER: stage === 'bridge' ? 'pg' : 'sqlite',
      QFMJ_EPHEMERAL_DB: '1',
      MOCK_ENGINES: '1',
      SEED_DEMO_USER: '0',
      STORAGE_DRIVER: 'local',
    };
    for (const k of ['SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'FFMPEG_PATH', 'FFPROBE_PATH'])
      if (process.env[k]) env[k] = process.env[k];
    if (stage === 'bridge') env.PG_TEST_URL = process.env.PG_TEST_URL;
    const child = fork(__filename, ['--worker'], {
      execArgv: ['--import', 'tsx'],
      serialization: 'advanced',
      env,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    let result;
    child.once('error', reject);
    child.once('message', (m) => {
      result = m;
    });
    child.once('exit', (code) => {
      if (code === 0 && result?.zip) return resolve(result);
      if (result?.reason) console.error(result.reason);
      reject(new Error(stage));
    });
    child.send({ stage, zip });
  });
}
async function main() {
  try {
    testDatabase(process.env.PG_TEST_URL);
  } catch {
    console.error('Set PG_TEST_URL to a dedicated local PostgreSQL database ending in _test.');
    process.exitCode = 2;
    return;
  }
  let stage = 'SQLite export';
  try {
    const source = await run('source');
    stage = 'PostgreSQL import and export';
    const bridge = await run('bridge', source.zip);
    stage = 'PostgreSQL frame comparison';
    assert.equal(source.frameHash, bridge.frameHash);
    console.log('OK SQLite → PostgreSQL');
    stage = 'SQLite reimport';
    const final = await run('return', bridge.zip);
    stage = 'SQLite frame comparison';
    assert.equal(final.frameHash, source.frameHash);
    console.log('OK PostgreSQL → SQLite');
    console.log(
      'Verified two shots, 3.5 seconds, two subtitle edits, two references, one shared MP4 and 12 decoded frames per stage.',
    );
  } catch {
    console.error(
      'Replay failed during ' +
        stage +
        '. Check the local test database, FFmpeg, FFprobe and project dependencies.',
    );
    process.exitCode = 1;
  }
}
if (require.main === module) {
  if (process.argv[2] === '--worker' && process.send) {
    process.once('message', ({ stage, zip }) =>
      worker(stage, zip)
        .then((result) => process.send(result, () => process.exit(0)))
        // Report only a fixed checkpoint, never the connection string, filesystem path or worker exception.
        .catch(() => process.send({ reason: 'Failed check: ' + checkpoint }, () => process.exit(1))),
    );
  } else void main();
}
module.exports = { testDatabase };
