// Called only inside the isolated schema created by pg-test-routes.cjs.
// Run from a disposable, built checkout: mock renders write local media.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

async function testProduction(db) {
  const schema = (await db.get('SELECT current_schema() AS name')).name;
  assert.match(schema, /^wc_test_[a-f0-9]{32}$/);
  assert.equal(schema, process.env.TEST_SCHEMA);
  assert.ok(fs.existsSync('.next/BUILD_ID'), 'build required');
  assert.ok(!fs.readdirSync('.').some(name => /^\.env($|\.)/.test(name) && name !== '.env.example' && name !== '.env.test.example'), 'use a clean checkout');
  const free = net.createServer();
  free.listen(0, '127.0.0.1');
  await once(free, 'listening');
  const port = free.address().port;
  await new Promise(resolve => free.close(resolve));
  const url = 'http://127.0.0.1:' + port;
  const audit = path.resolve('data', 'egress-test-' + randomUUID());
  fs.mkdirSync(path.dirname(audit), { recursive: true });
  const child = spawn(process.execPath, ['--require', require.resolve('./test-demo-network.cjs'),
    require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    stdio: 'ignore',
    env: {
      PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, NODE_ENV: 'production',
      DATABASE_URL: process.env.DATABASE_URL, DB_DRIVER: 'pg', SEED_DEMO_USER: '1',
      JWT_SECRET: process.env.JWT_SECRET, DEMO_PASSWORD: process.env.DEMO_PASSWORD, MOCK_ENGINES: '1',
      APP_URL: url, NEXT_TELEMETRY_DISABLED: '1', TEST_NETWORK_AUDIT: audit,
      OPENAI_API_KEY: 'fixture-' + randomUUID(), MINIMAX_API_KEY: 'fixture-' + randomUUID(),
      SEEDANCE_ARK_API_KEY: 'fixture-' + randomUUID(),
    },
  });
  const exited = once(child, 'exit');
  let stage = 'startup';
  try {
    for (let i = 0; i < 60; i++) {
      if (child.exitCode !== null) throw Error('server stopped');
      if (await fetch(url + '/api/health').then(res => res.ok).catch(() => false)) break;
      await delay(500);
    }
    stage = 'login';
    const login = await fetch(url + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'demo@qfmanju.ai', password: process.env.DEMO_PASSWORD }) });
    assert.equal(login.status, 200);
    const { token } = await login.json();
    assert.ok(token);
    const headers = { authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const actor = await db.get('SELECT id FROM users WHERE email=?', ['demo@qfmanju.ai']);
    stage = 'creation';
    const response = await fetch(url + '/api/create-stream', { method: 'POST', headers, signal: AbortSignal.timeout(300000),
      body: JSON.stringify({ idea: '雨后小镇的夜市即将打烊，修伞匠在最后一把伞上发现了手绘地图。他沿灯笼走过石桥，把小木船送回修船铺。', duration: 30, aspect: '16:9' }) });
    if (response.status !== 200) {
      const reason = await response.json().catch(() => ({}));
      console.error('Creation HTTP', response.status, /^[a-z_]{1,32}$/.test(reason.code) ? reason.code : 'unknown');
      throw Error('creation refused');
    }
    const events = (await response.text()).split('\n').filter(x => x.startsWith('data: ')).map(x => JSON.parse(x.slice(6)));
    stage = 'pipeline';
    const complete = events.find(e => e.type === 'complete')?.data;
    if (!complete) {
      const steps = events.filter(e => e.type === 'step').map(e => e.data?.step).filter(s => /^[a-z_]{1,24}$/i.test(s));
      console.error('Last pipeline step', steps.at(-1) || 'none');
      throw Error('no complete event');
    }
    const id = complete.projectId;
    stage = 'asset persistence';
    const owner = await db.get('SELECT user_id,script_data FROM projects WHERE id=?', [id]);
    assert.equal(owner.user_id, actor.id);
    assert.ok(owner.script_data);
    const assets = await db.query('SELECT DISTINCT type FROM project_assets WHERE project_id=?', [id]);
    for (const type of ['script', 'storyboard', 'video', 'final_video']) {
      stage = 'asset ' + type;
      assert.ok(assets.some(r => r.type === type));
    }
    stage = 'project reopen';
    const reopen = await fetch(url + '/api/projects/' + encodeURIComponent(id), { headers });
    assert.equal(reopen.status, 200);
    assert.ok(JSON.stringify(await reopen.json()).includes(id));
    stage = 'playable output';
    const master = new URL(complete.editResult.finalVideoUrl, url);
    assert.equal(master.origin, url);
    const movie = await fetch(master, { headers: { ...headers, range: 'bytes=0-127' }, redirect: 'error' });
    assert.ok(movie.ok);
    assert.equal(Buffer.from(await movie.arrayBuffer()).subarray(4, 8).toString(), 'ftyp');
    stage = 'ledger';
    const spend = await db.get('SELECT COALESCE(SUM(cost_cny),0) AS s FROM cost_log WHERE project_id=?', [id]);
    assert.equal(Number(spend.s), 0);
    stage = 'outbound requests';
    assert.equal(fs.readFileSync(audit, 'utf8'), 'active\n');
    console.log('OK production login, mock creation, PostgreSQL assets, project reload, MP4, zero estimated spend and local network');
  } catch (err) {
    console.error('Production check stopped at', stage, err.code || err.name);
    throw err;
  } finally {
    child.kill();
    await Promise.race([exited, delay(3000, null, {ref: false})]);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    fs.rmSync(audit, {force: true});
  }
}
module.exports = { testProduction };
