// Offline operations drill. Never run a configured worker, provider or user database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { randomUUID, createHash } = require('node:crypto');
const stages = {
  accepted: '提交后',
  result: '下载前',
  stored: '素材入库后',
  billed: '结算后',
};
const digest = (value) => createHash('sha256').update(value).digest('hex');
const stopCode = 73;

async function worker(action, stage) {
  // Data files are relative to cwd. Refuse all paths except a directory this parent initialized.
  const cwd = fs.realpathSync(process.cwd());
  assert.equal(path.dirname(cwd), fs.realpathSync(os.tmpdir()));
  assert.match(path.basename(cwd), /^wind-queue-drill-[a-z0-9]+$/i);
  assert.equal(fs.readFileSync('marker', 'utf8'), process.env.DRILL_NONCE);
  assert.equal(process.env.DB_DRIVER, 'sqlite');
  assert.ok(Object.hasOwn(stages, stage));
  assert.ok(action === 'interrupt' || action === 'recover');
  global.fetch = async () => {
    throw Error('Offline drill');
  };
  const { db, now, dbPath } = require('../lib/db.ts');
  assert.equal(fs.realpathSync(dbPath), path.join(cwd, 'data', 'qfmj.db'));
  const queue = require('../lib/repos/pipeline-job-repo.ts');
  const orders = require('../lib/repos/video-submission-repo.ts');
  const { upsertAsset, listProjectAssets } = require('../lib/repos/asset-repo.ts');
  const { recordCostLog } = require('../lib/repos/cost-log-repo.ts');
  const { videoCostEvidence } = require('../lib/video-cost-evidence.ts');
  const owner = 'drill',
    projectId = 'drill-project';
  const scope = { projectId, shot: 1, run: 'drill-run', seconds: 1 };
  const stop = (point) => {
    if (action === 'interrupt' && stage === point) {
      fs.writeFileSync('stop', point, { flag: 'wx' });
      // Exit from inside the active operation without resolving the promise or running its finally.
      process.exit(stopCode);
    }
  };
  if (action === 'interrupt') {
    db.prepare(
      "INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES(?,'drill@example.invalid','fixture','disabled','member',?)",
    ).run(owner, now());
    db.prepare(
      "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'fixture','active',?,?)",
    ).run(projectId, owner, now(), now());
    await queue.enqueuePipelineJob({ projectId, userId: owner, type: 'create', payload: {} });
    assert.ok(await queue.claimNextJob());
    await orders.submitVideoOnce(scope, 'fixture', 0, async () => {
      orders.beganVideoRequest();
      const taskId = randomUUID();
      const bytes = Buffer.from('Wind Comic drill ' + taskId);
      // Simulated external evidence survives independently of the application database.
      const result = {
        upstreamId: taskId,
        videoUrl: 'https://fixture.invalid/' + taskId,
        billingReceipt: { taskId, amount: 0.25, final: true, currency: 'CNY' },
      };
      fs.appendFileSync('provider-ledger', taskId + '\n');
      fs.writeFileSync('source', bytes, { flag: 'wx' });
      fs.writeFileSync('receipt', JSON.stringify({ result, content: digest(bytes) }), { flag: 'wx' });
      await orders.acceptedVideoRequest(taskId);
      stop('accepted');
      return result;
    });
    stop('result');
  }
  const { result, content } = JSON.parse(fs.readFileSync('receipt', 'utf8'));
  const proof = videoCostEvidence(result);
  assert.deepEqual(proof, { source: 'receipt', cny: 0.25 });
  const receipt = db.prepare('SELECT * FROM project_video_submissions').get();
  assert.equal(receipt.receipt_digest, digest(result.upstreamId));
  assert.equal(receipt.shot_number, scope.shot);
  assert.equal(receipt.project_id, projectId);
  if (stage !== 'accepted') {
    assert.equal(receipt.status, 'finished');
    assert.equal(receipt.result_digest, digest(result.videoUrl));
    assert.deepEqual(JSON.parse(receipt.cost_evidence), proof);
  }
  assert.equal(digest(fs.readFileSync('source')), content);
  if (action === 'recover') {
    assert.equal(fs.readFileSync('stop', 'utf8'), stage);
    const expected = { accepted: [0, 0], result: [0, 0], stored: [1, 0], billed: [1, 1] }[stage];
    assert.deepEqual(
      [
        db.prepare('SELECT COUNT(*) AS n FROM project_assets').get().n,
        db.prepare('SELECT COUNT(*) AS n FROM cost_log').get().n,
      ],
      expected,
    );
    const stale = new Date(Date.now() - 31 * 60_000).toISOString();
    db.prepare('UPDATE pipeline_jobs SET heartbeat_at=?').run(stale);
    await queue.recoverOrphanJobs();
    await assert.rejects(orders.assertNoPendingVideo(scope), { code: 'VIDEO_SUBMISSION_PENDING' });
    if (stage === 'accepted') {
      // Model a human checking the independent receipt after the protection window.
      assert.equal((await queue.getLatestJobByProject(projectId)).step, 'video-review');
      assert.equal(await queue.claimNextJob(), null);
      assert.equal(receipt.status, 'accepted');
      db.prepare('UPDATE project_video_submissions SET updated_at=?').run(stale);
      assert.equal(await orders.markVideoReviewed(projectId, receipt.id, stale), true);
      assert.equal(await queue.claimNextJob(), null);
    } else {
      const next = await queue.claimNextJob();
      assert.equal(next.attempts, 2);
    }
  }
  async function reconcile() {
    if (!fs.existsSync('copy')) fs.copyFileSync('source', 'copy', fs.constants.COPYFILE_EXCL);
    assert.equal(digest(fs.readFileSync('copy')), content);
    if (!(await listProjectAssets(projectId)).length) {
      await upsertAsset({
        projectId,
        type: 'video',
        shotNumber: 1,
        name: 'fixture',
        data: { content },
        persistentUrl: '/fixture/copy',
      });
    }
    stop('stored');
    const logged = db.prepare('SELECT cost_cny FROM cost_log WHERE project_id=?').all(projectId);
    if (!logged.length)
      assert.equal(
        await recordCostLog({ userId: owner, projectId, engine: 'video-drill', costCny: proof.cny }),
        true,
      );
    stop('billed');
  }
  await reconcile();
  assert.equal(action, 'recover');
  await reconcile();
  await assert.rejects(
    orders.submitVideoOnce(scope, 'fixture', 0, async () => {
      fs.appendFileSync('provider-ledger', 'duplicate\n');
    }),
    { code: 'VIDEO_SUBMISSION_PENDING' },
  );
  const outputs = await listProjectAssets(projectId);
  assert.equal(outputs.length, 1);
  assert.equal(outputs[0].shot_number, 1);
  assert.equal(outputs[0].persistent_url, '/fixture/copy');
  assert.equal(JSON.parse(outputs[0].data).content, content);
  assert.equal(fs.readFileSync('provider-ledger', 'utf8'), result.upstreamId + '\n');
  assert.deepEqual(db.prepare('SELECT cost_cny FROM cost_log').all(), [{ cost_cny: proof.cny }]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM project_video_submissions').get().n, 1);
  const job = await queue.getLatestJobByProject(projectId);
  if (stage !== 'accepted') assert.equal(await queue.completeJob(job.id, job.attempts), true);
  assert.equal(await queue.claimNextJob(), null);
  db.close();
  process.stdout.write(
    JSON.stringify({
      stage,
      manual: stage === 'accepted',
      orders: 1,
      assets: outputs.length,
      entries: 1,
      fixtureCny: proof.cny,
      contentMatched: true,
    }),
  );
}
function runDrill() {
  const rows = [];
  for (const stage of Object.keys(stages)) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'wind-queue-drill-'));
    try {
      const nonce = randomUUID();
      fs.writeFileSync(path.join(cwd, 'marker'), nonce, { flag: 'wx' });
      for (const action of ['interrupt', 'recover']) {
        const child = spawnSync(
          process.execPath,
          [
            '--import',
            require('node:url').pathToFileURL(require.resolve('tsx')).href,
            __filename,
            '--worker',
            action,
            stage,
          ],
          {
            cwd,
            timeout: 60000,
            encoding: 'utf8',
            env: {
              ...Object.fromEntries(
                ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR']
                  .filter((k) => process.env[k])
                  .map((k) => [k, process.env[k]]),
              ),
              TSX_TSCONFIG_PATH: path.resolve(__dirname, '../tsconfig.json'),
              DB_DRIVER: 'sqlite',
              MOCK_ENGINES: '1',
              SEED_DEMO_USER: '0',
              DRILL_NONCE: nonce,
            },
          },
        );
        if (child.status !== (action === 'interrupt' ? stopCode : 0)) {
          throw Error(
            'Drill failed at ' +
              stage +
              '/' +
              action +
              ' ' +
              (child.error?.code || child.status) +
              ' ' +
              (child.stderr || '')
                .split('\n')
                .find((l) => /^(?:Error|TypeError|SqliteError|AssertionError)/.test(l)),
          );
        }
        if (action === 'recover') rows.push(JSON.parse(child.stdout.trim().split('\n').pop()));
      }
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  }
  return rows;
}
function html(rows) {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>队列恢复演练</title>
 <style>*{box-sizing:border-box}body{margin:0;background:#131614;color:#f7f5ef;font:16px/1.65 system-ui}main{max-width:900px;margin:5vh auto;padding:0 22px}
 header{font:600 12px monospace;letter-spacing:2px;color:#accdbb}h1{margin:.3em 0;font-size:clamp(26px,4vw,42px)}h2{margin:6px 0;font-size:21px}
 section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:16px}article{background:#1d231f;border:1px solid #354037;border-radius:12px;padding:20px}b{color:#92e5b4}p{color:#c6ccc6;font-size:14px}.check{color:#f5c16b}</style>
 <main><header>WIND COMIC / SQLITE</header><h1>队列恢复演练 · 4 项通过</h1>
 <p>每项单独中止进程，再由新进程读取临时库和模拟订单。仅在本机核对样本字节与模拟账目，无真实扣费。</p><section>
 ${rows
   .map(
     (
       r,
       i,
     ) => `<article><b>0${i + 1}　内容一致</b><h2>${stages[r.stage]}</h2><div>订单 ${r.orders} · 成果 ${r.assets} · 账目 ${r.entries}</div>
 <p>模拟结算 ¥${r.fixtureCny.toFixed(2)}</p><strong class="${r.manual ? 'check' : ''}">${r.manual ? '先暂停，再模拟人工核对回执' : '断点接手，重复核对未新增成果'}</strong></article>`,
   )
   .join('')}
 </section><p>本次仅使用固定样本。线上回执缺失、文件过期或费用不明时，请联系服务商核实后再操作。</p></main></html>`;
}
if (process.argv[2] === '--worker') {
  worker(process.argv[3], process.argv[4]).catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
} else {
  const format = process.argv[2] || '--text';
  if (!['--text', '--json', '--html'].includes(format) || process.argv.length > 3)
    throw Error('Use --text, --json or --html');
  const rows = runDrill();
  if (format === '--html') console.log(html(rows));
  else if (format === '--json') console.log(JSON.stringify({ offline: true, rows }));
  else
    for (const r of rows)
      console.log(
        'OK',
        stages[r.stage],
        r.manual ? '模拟人工核对' : '重新接手',
        '订单',
        r.orders,
        '成果',
        r.assets,
        '模拟账目',
        r.entries,
      );
}
