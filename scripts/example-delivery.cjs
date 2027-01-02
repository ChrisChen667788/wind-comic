#!/usr/bin/env node
// Five self-contained examples only. Run the application in a new temporary working directory.
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { execFileSync } = require('node:child_process');
const { createHash, randomUUID, randomBytes } = require('node:crypto');
const { parseArgs, isDeepStrictEqual } = require('node:util');
const assert = require('node:assert/strict');
const ids = ['drama', 'comic', 'cinema', 'campaign', 'tourism'];
const questions = [
  '多集短剧中，反打重拍后的同一件道具由谁确认？',
  '漫剧角色换装后，哪些配色变化应保留到下一集？',
  '电影剪辑师在专业剪辑软件中能否逐帧复原切点和声轨？',
  '广告切换渠道规格后，产品外观和文案安全区如何复审？',
  '文旅片中如何持续标注实景来源和虚构景观？',
];
const hash = (data) => createHash('sha256').update(data).digest('hex');
const write = (file, data) => fs.writeFileSync(file, data, { flag: 'wx', mode: 0o600 });
const size = 48 * 48;
function frameDiff(a, b) {
  let sum = 0;
  for (let i = 0; i < size; i++) sum += Math.abs(a[i] - b[i]);
  return sum / size;
}
// Compare low-resolution luminance after decoding. Encoding can change pixel values.
function compareFrames(before, after, patch, offset) {
  assert.equal(before.length, 240 * size);
  assert.equal(after.length, before.length);
  assert(Number.isInteger(offset) && offset >= 0 && patch.length >= (offset + 48) * size);
  const frame = (b, i) => b.subarray(i * size, (i + 1) * size);
  let replaced = 0,
    retained = 0,
    maxError = 0;
  for (let i = 0; i < 240; i++) {
    const change = i >= 96 && i < 144;
    const original = frame(before, i),
      target = change ? frame(patch, offset + i - 96) : original,
      actual = frame(after, i);
    const err = frameDiff(target, actual);
    assert(err < 4);
    if (change) {
      assert(err < frameDiff(original, actual));
      replaced++;
    } else retained++;
    maxError = Math.max(err, maxError);
  }
  return { replaced, retained, maxMeanLumaError: Number(maxError.toFixed(3)) };
}

function demoEnv(temp) {
  return {
    PATH: process.env.PATH,
    HOME: temp,
    TMPDIR: temp,
    TEMP: temp,
    TMP: temp,
    NODE_PATH: path.resolve(__dirname, '../node_modules'),
    TSX_TSCONFIG_PATH: path.resolve(__dirname, '../tsconfig.json'),
    SEED_DEMO_USER: '0',
    DB_DRIVER: 'sqlite',
    STORAGE_DRIVER: 'local',
    MOCK_ENGINES: '1',
    NEXT_TELEMETRY_DISABLED: '1',
  };
}
function readExample(dir, id) {
  assert(ids.includes(id));
  const candidates = ['study-', 'wind-comic-study-']
    .map((prefix) => path.join(dir, prefix + id + '.zip'))
    .filter((f) => fs.existsSync(f));
  assert.equal(candidates.length, 1);
  const stat = fs.lstatSync(candidates[0]);
  assert(stat.isFile() && stat.size > 0 && stat.size <= 8 * 1024 * 1024);
  return fs.readFileSync(candidates[0]);
}
async function validateExample(bytes, id) {
  const { checkHandoff } = require('../lib/handoff-check.ts');
  const { trialPackage } = require('../lib/trial-handoff.ts');
  const { index, files } = await checkHandoff(bytes);
  assert.equal(files.size, 3);
  let i = 0;
  const model = await trialPackage(id, async () => files.get(index.media[i++].file));
  assert(isDeepStrictEqual((await checkHandoff(model)).index, index));
  return index;
}
let phase = '输入';
async function exercise(input, out) {
  assert.equal(process.env.MOCK_ENGINES, '1');
  assert.equal(process.env.DB_DRIVER, 'sqlite');
  assert.equal(process.env.STORAGE_DRIVER, 'local');
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  globalThis.fetch = async () => {
    throw Error('offline');
  };
  const { db, dbPath, now } = require('../lib/db.ts');
  const { trials } = require('../lib/trial-scenes.ts');
  const { restoreHandoff } = require('../lib/handoff-restore.ts');
  const { buildHandoff } = require('../lib/project-handoff.ts');
  const { checkHandoff } = require('../lib/handoff-check.ts');
  const { listProjectAssets, createAsset } = require('../lib/repos/asset-repo.ts');
  const { storagePut } = require('../lib/storage.ts');
  const { stillFrameToVideo, concatVideosSimple } = require('../services/video-composer.ts');
  const { planAndExecute } = require('../services/segment-retake.service.ts');
  const { resolveFFmpegPath, resolveFFprobePath } = require('../lib/ffmpeg-bin.ts');
  const { totalCostCny } = require('../lib/cost-rollup.ts');
  const { pipelineCostForBudget } = require('../lib/mock-cost.ts');
  const { createSnapshot, verifySnapshot } = await import('./backup-snapshot.mjs');
  const { recoveryReport } = await import('./recovery-report.mjs');
  assert.equal(dbPath, path.resolve('data/qfmj.db'));
  const user = randomUUID(),
    rows = [],
    saved = [];
  db.prepare(
    "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','Example','member',?)",
  ).run(user, user + '@example.invalid', now());
  const small = (file) =>
    execFileSync(
      resolveFFmpegPath(),
      [
        '-v',
        'error',
        '-xerror',
        '-i',
        file,
        '-vf',
        'scale=48:48,format=gray',
        '-an',
        '-vsync',
        '0',
        '-f',
        'rawvideo',
        '-',
      ],
      { timeout: 60000, maxBuffer: 2 << 20, stdio: 'pipe' },
    );
  const inspect = (file) =>
    JSON.parse(
      execFileSync(
        resolveFFprobePath(),
        [
          '-v',
          'error',
          '-select_streams',
          'v:0',
          '-show_entries',
          'stream=width,height,nb_frames,duration,r_frame_rate',
          '-of',
          'json',
          file,
        ],
        { timeout: 30000, stdio: 'pipe' },
      ),
    ).streams[0];
  const charge = (db, id) =>
    db.prepare('SELECT cost_cny AS costCny FROM cost_log WHERE project_id=?').all(id);
  for (const id of ids) {
    const scene = trials[id];
    phase = id + ' · 交接';
    const zip = readExample(input, id),
      index = await validateExample(zip, id);
    const { projectId, files, missing } = await restoreHandoff(zip, user);
    assert.equal(files, 3);
    assert.equal(missing, 0);
    const assets = await listProjectAssets(projectId);
    const exchanged = await buildHandoff(projectId, assets, true);
    const returned = await checkHandoff(exchanged.zip);
    assert.equal(returned.files.size, 3);
    assert.deepEqual(
      returned.index.shots.map((s) => [s.number, s.duration, s.description]),
      index.shots.map((s) => [s.number, s.duration, s.description]),
    );
    // Re-export strips metadata and uses lossless WebP. Compare decoded pixels, not compressed bytes.
    const incoming = await checkHandoff(zip);
    const pixels = async (bytes) =>
      require('sharp')(bytes, { limitInputPixels: 4000000 })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
    assert.equal(returned.index.media.length, 3);
    for (const item of index.media) {
      const out = returned.index.media.find((row) => row.kind === item.kind && row.shot === item.shot);
      assert.equal(out?.state, 'ready');
      const a = await pixels(incoming.files.get(item.file)),
        b = await pixels(returned.files.get(out.file));
      assert.equal(a.info.width, b.info.width);
      assert.equal(a.info.height, b.info.height);
      assert(a.data.equals(b.data));
    }
    phase = id + ' · 原片';
    const [w, h] = scene.ratio.split(':').map(Number),
      stage = path.resolve(id);
    fs.mkdirSync(stage);
    const clips = [];
    for (const s of index.shots) {
      const url = assets.find((a) => a.type === 'storyboard' && a.shot_number === s.number)?.persistent_url;
      assert(url?.startsWith('/api/serve-file?key='));
      clips.push(
        await stillFrameToVideo(url, s.duration, stage, 'in', {
          w: w === 1 ? 640 : w * 60,
          h: h === 1 ? 640 : h * 60,
        }),
      );
    }
    const original = await concatVideosSimple(clips, undefined, stage);
    const originalHash = hash(fs.readFileSync(original));
    phase = id + ' · 片段替换';
    const edit = await planAndExecute({
      sourcePath: original,
      patchPath: clips[0],
      shotDurationS: 10,
      fromS: 4,
      toS: 6,
      engineMinDurationS: 3,
      fps: 24,
      outputDir: stage,
    });
    const movie = edit.outputPath;
    assert.equal(hash(fs.readFileSync(original)), originalHash);
    const before = inspect(original),
      after = inspect(movie);
    for (const info of [before, after]) {
      assert.equal(info.width * h, info.height * w);
      assert.equal(info.r_frame_rate, '24/1');
      assert.equal(Number(info.nb_frames), 240);
      assert(Math.abs(Number(info.duration) - 10) < 0.01);
    }
    assert.equal(before.width, after.width);
    assert.equal(before.height, after.height);
    phase = id + ' · 逐帧核对';
    const comparison = compareFrames(
      small(original),
      small(movie),
      small(clips[0]),
      Math.round(edit.plan.trimFromS * 24),
    );
    const films = [];
    for (const [type, file] of [
      ['final_video', original],
      ['final_video_alt', movie],
    ]) {
      const data = fs.readFileSync(file);
      const stored = await storagePut(data, 'video/mp4', '.mp4');
      assert.equal(stored.driver, 'local');
      await createAsset({ projectId, type, name: type, persistentUrl: stored.url });
      const name = id + (type === 'final_video' ? '-before' : '-after') + '.mp4';
      films.push({ name, sha256: hash(data) });
      saved.push({
        projectId,
        name,
        digest: hash(data),
        localSegment: path.relative(path.resolve('data'), stored.absPath),
      });
    }
    phase = id + ' · 本机对账';
    const charges = charge(db, projectId);
    assert.equal(pipelineCostForBudget(), 0);
    assert.equal(charges.length, 0);
    assert.equal(totalCostCny(charges), 0);
    rows.push({
      id,
      label: scene.label,
      title: scene.title,
      review: scene.check,
      source: '内置示例',
      zipSha256: hash(zip),
      shots: 3,
      boards: 3,
      frames: 240,
      comparison,
      films,
      ledgerRows: 0,
      localCny: 0,
    });
  }
  phase = '快照';
  const snap = path.resolve('snapshots'),
    restores = path.resolve('restores');
  fs.mkdirSync(snap);
  fs.mkdirSync(restores);
  const copy = await createSnapshot(snap);
  db.close();
  const dir = path.join(snap, copy.directory);
  phase = '恢复与解码';
  const result = await recoveryReport(dir);
  assert.equal(result.verdict, 'local_verified');
  assert.equal(result.after.projects, 5);
  assert.equal(result.after.finals, 10);
  assert.equal(result.after.decoded, 10);
  phase = '回退副本';
  const check = await verifySnapshot(dir, restores);
  const other = path.join(restores, check.directory);
  const Database = require('better-sqlite3');
  const restored = new Database(path.join(other, 'qfmj.db'), { readonly: true, fileMustExist: true });
  try {
    for (const record of saved) {
      assert(!record.localSegment.startsWith('..') && !path.isAbsolute(record.localSegment));
      const data = fs.readFileSync(path.join(other, record.localSegment));
      assert.equal(hash(data), record.digest);
      assert.equal(charge(restored, record.projectId).length, 0);
      write(path.join(out, record.name), data);
    }
  } finally {
    restored.close();
  }
  write(
    path.join(out, 'sample.json'),
    JSON.stringify(
      { rows, recovered: result.after.decoded, snapshotFiles: copy.count, passes: result.passes },
      null,
      2,
    ),
  );
}
function page({ rows, recovered, history }) {
  const esc = (s) =>
    String(s)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const cards = rows
    .map((r, i) => {
      const links = r.films
        .map(
          (_, j) =>
            '<a href="' +
            ids[i] +
            (j ? '-after' : '-before') +
            '.mp4">' +
            (j ? '查看替换版' : '查看原版') +
            '</a>',
        )
        .join(' ');
      return (
        '<article><b>' +
        esc(r.label) +
        '</b><h2>' +
        esc(r.title) +
        '</h2><div>' +
        links +
        '</div><p>替换 ' +
        r.comparison.replaced +
        ' 帧，保留区 ' +
        r.comparison.retained +
        ' 帧。两版均为 240 帧，恢复后可解码。</p><p>人工复核 · ' +
        esc(r.review) +
        '</p><details><summary>下一轮研究问题</summary><p>' +
        questions[i] +
        '</p></details></article>'
      );
    })
    .join('');
  const count = history
    ? esc(history.from) +
      ' 至 ' +
      esc(history.to) +
      ' 共 ' +
      history.independent +
      ' 个独立版本，另有 ' +
      history.patches +
      ' 个补丁。起点和本次演练不计入。'
    : '未提供标签区间，未核对版本数量。';
  return (
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>Wind Comic · 交付演练</title><style>body{margin:2rem auto;max-width:65rem;padding:0 1rem;font:1rem/1.6 system-ui;background:#f3f7f6;color:#152d30;overflow-wrap:anywhere}h1{font-size:clamp(1.4rem,4vw,2rem);text-wrap:balance}h1 span{display:inline-block}h2{font-size:1.2rem;margin:.3rem 0 1rem}main{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(min(18rem,100%),1fr))}article{background:white;padding:1.2rem;border:1px solid #cadcd8;border-radius:.8rem}b,summary{color:#05554b}a{display:inline-block;border-radius:.45rem;padding:.55rem .8rem;color:white;background:#0c6054}a:first-child{color:#123e3a;background:#e5f4ef}summary{cursor:pointer}</style><body><b>Wind Comic · 离线演练</b><h1><span>五套示例已恢复</span> <span>真实项目待验收</span></h1><p>内置原创示意分镜，每个工程往返 3 张图。将第 4 秒至第 6 秒替换为第一镜的片段，比较解码后的低分辨率亮度。恢复并复核 ' +
    recovered +
    ' 个无声文件。演示账本 0 笔，未核对付费渠道账单。</p><p>' +
    count +
    '</p><main>' +
    cards +
    '</main><p>尚需逐项确认真实素材授权、人工验片、设备播放和外部账单。示例结果不计入真实项目验收。</p></body></html>'
  );
}

async function main(args) {
  const { values: v } = parseArgs({
    args,
    options: Object.fromEntries(['examples', 'out', 'from', 'to'].map((key) => [key, { type: 'string' }])),
  });
  assert(v.out && v.examples && !!v.from === !!v.to);
  const input = fs.realpathSync(v.examples),
    out = path.resolve(v.out);
  assert(!fs.existsSync(out));
  let history = null;
  if (v.from) {
    phase = '核对标签';
    const { collectMilestone } = await import('./milestone-pack.mjs');
    const { from, to, target, independent, patches } = collectMilestone(v.from, v.to);
    history = { from, to, target, independent, patches };
  }
  phase = '隔离演练';
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wc-demo-')));
  try {
    const exported = path.join(dir, 'result');
    fs.mkdirSync(exported, { mode: 0o700 });
    try {
      execFileSync(
        process.execPath,
        ['--import', require.resolve('tsx'), __filename, '--sample-worker', input, exported],
        { cwd: dir, timeout: 600000, stdio: 'pipe', env: demoEnv(dir) },
      );
    } catch (error) {
      const match = error.stderr?.toString().match(/SAMPLE ([a-z ·\u4e00-\u9fff]{1,36}) (\d{1,5})/);
      if (match) phase = match[1] + ' #' + match[2];
      throw Error('sample');
    }
    const data = JSON.parse(fs.readFileSync(path.join(exported, 'sample.json'), 'utf8'));
    assert.deepEqual(
      data.rows.map((r) => r.id),
      ids,
    );
    assert.equal(data.recovered, 10);
    const r = {
      format: 'wind-example-drill-1',
      realProjectsVerified: 0,
      realProjectsPending: 5,
      history,
      ...data,
    };
    phase = '输出';
    fs.mkdirSync(out, { mode: 0o700 });
    for (const id of ids)
      for (const part of ['before', 'after']) {
        const name = id + '-' + part + '.mp4';
        write(path.join(out, name), fs.readFileSync(path.join(exported, name)));
      }
    write(path.join(out, 'summary.json'), JSON.stringify(r, null, 2) + '\n');
    write(path.join(out, 'index.html'), page(r));
    console.log('本机示例通过 5/5，真实项目仍待验收。');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
async function worker() {
  const base = process.cwd();
  assert(path.basename(base).startsWith('wc-demo-') && fs.realpathSync(process.env.HOME) === base);
  assert(!fs.existsSync(path.join(base, 'data')) && process.argv[4] === path.join(base, 'result'));
  await exercise(process.argv[3], process.argv[4]);
}
module.exports = { compareFrames, demoEnv, validateExample, readExample, page };
if (require.main === module) {
  if (process.argv[2] === '--sample-worker') {
    worker().catch((e) => {
      console.error('SAMPLE', phase, e.stack?.match(/example-delivery\.cjs:(\d+)/)?.[1] || 0);
      process.exitCode = 1;
    });
  } else
    main(process.argv.slice(2)).catch(() => {
      console.error('演练未通过，请检查输入、工具及新目录。阶段为 ' + phase);
      process.exitCode = 1;
    });
}
