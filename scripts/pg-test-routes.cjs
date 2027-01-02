// Only a dedicated local test database is accepted. Each run creates its own search path.
const { Client } = require('pg');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const requireLocal = require('node:module').createRequire(process.cwd() + '/package.json');

// Fork only from inside the isolated schema. Expose no task contents in stdout.
async function recoverInWorker(claim = false) {
  const run = require('node:util').promisify(require('node:child_process').execFile);
  const code = `
    const db = require('./lib/db-driver.ts').getDbDriver();
    (async () => {
      const row = await db.get('SELECT current_schema() AS name');
      if (row.name !== process.env.TEST_SCHEMA || !/^wc_test_[a-f0-9]{32}$/.test(row.name)) process.exit(1);
      const repo = require('./lib/repos/pipeline-job-repo.ts');
      if (process.env.CLAIM_ONLY === '1') {
        const row = await repo.claimNextJob();
        if (row) await repo.appendJobProgress(row.id,{type:'claimed-once',data:{}},row.attempts);
        return process.stdout.write(row ? '1' : '0', () => process.exit(0));
      }
      const result = await repo.recoverOrphanJobs();
      process.stdout.write(String(result.requeued), () => process.exit(0));
    })().catch(() => process.exit(1));
  `;
  const { stdout } = await run(process.execPath, ['--import', 'tsx', '-e', code], {
    timeout: 30000,
    env: { CLAIM_ONLY: claim ? '1' : '0', PATH: process.env.PATH, DATABASE_URL: process.env.DATABASE_URL, DB_DRIVER: 'pg',
      TEST_SCHEMA: process.env.TEST_SCHEMA, QFMJ_EPHEMERAL_DB: '1', SEED_DEMO_USER: '0' },
  });
  return Number(stdout);
}

async function verify() {
  const url = new URL(process.env.PG_TEST_URL);
  const schema = 'wc_test_' + randomUUID().replaceAll('-', '');
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/^\/[a-z0-9_]+_test$/.test(url.pathname) ||
    [...url.searchParams.keys()].some((k) => k !== 'host') ||
    (url.searchParams.has('host') && !url.searchParams.get('host').startsWith('/'))
  ) {
    throw Error('local test database required');
  }
  const admin = new Client({ connectionString: url.toString() });
  await admin.connect();
  try {
    assert.equal((await admin.query('select current_database() as db')).rows[0].db, url.pathname.slice(1));
    await admin.query('CREATE SCHEMA ' + schema);
    try {
      url.searchParams.set('options', '-c search_path=' + schema);
      Object.assign(process.env, {
        DB_DRIVER: 'pg',
        TEST_SCHEMA: schema,
        DATABASE_URL: url.toString(),
        QFMJ_EPHEMERAL_DB: '1',
        MOCK_ENGINES: '1',
        SEED_DEMO_USER: '1',
        DEMO_PASSWORD: randomUUID(),
        JWT_SECRET: randomUUID() + randomUUID(),
      });
      const db = requireLocal('./lib/db-driver.ts').getDbDriver();
      assert.equal((await db.get('SELECT current_schema() AS name')).name, schema);
      const migrate = async ddl => {
        for (const statement of ddl
          .split(';')
          .map((s) => s.replace(/--[^\n]*/g, '').trim())
          .filter(Boolean)) {
          await db.run(statement);
        }
      };
      if (process.argv.includes('--upgrade')) {
        await require('./test-db-upgrade.cjs').pgUpgrade(db, migrate);
      } else {
        const ddl = requireLocal('./lib/db-schema-export.ts').buildPgMigrationDdl();
        await migrate(ddl);
        await migrate(ddl);
      }
      await main();
      if (process.argv.includes('--production')) {
        await require('./test-production-pg.cjs').testProduction(db);
      }
    } finally {
      await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    }
  } finally {
    await admin.end();
  }
}
async function main() {
  const db = requireLocal('./lib/db-driver.ts').getDbDriver();
  assert.equal(db.dialect, 'postgres');
  const { seedPgDemo } = requireLocal('./lib/pg-demo.ts');
  await Promise.all([seedPgDemo(), seedPgDemo()]);
  const u = await requireLocal('./lib/repos/user-repo.ts').findUserByEmail('demo@qfmanju.ai');
  assert.equal(u.role, 'member');
  const token = requireLocal('./app/api/auth/lib.ts').signToken(u);
  function req(method = 'GET', body) {
    return new Request('http://localhost/api/projects', {
      method,
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    });
  }
  {
    const check = requireLocal('./lib/deployment-check.ts');
    const report = await check.checkDeployment(db);
    assert.equal(report.driver, 'postgres');
    assert.equal(report.checks.database.state, 'ok');
    assert.ok(!JSON.stringify(report).includes('/'));
    const route = requireLocal('./app/api/admin/deployment/route.ts');
    assert.equal((await route.GET(req())).status, 403);
    console.log('OK deployment readiness uses live PostgreSQL and rejects ordinary sessions');
  }
  {
    const repo = requireLocal('./lib/repos/character-repo.ts');
    const role = await repo.createCharacter({userId:u.id,name:'档案',appearance:'直发',imageUrls:['fixture'],aliases:['小云']});
    const route = requireLocal('./app/api/characters/[id]/editions/route.ts');
    const ctx = {params:Promise.resolve({id:role.id})};
    const save = (part,value) => route.PATCH(req('PATCH',{part,value,revision:1}),ctx);
    const writes = await Promise.all([save('appearance','卷发'),save('appearance','短发'),save('tone','低声')]);
    assert.deepEqual(writes.map(r=>r.status).sort(),[200,200,409]);
    const result = await (await route.GET(req(),ctx)).json();
    assert.equal(result.editions.appearance[1].revision,2);
    assert.equal(result.editions.tone[1].value,'低声');
    assert.deepEqual(JSON.parse((await repo.getCharacter(role.id)).image_urls),['fixture']);
    assert.equal(await repo.updateCharacterProfile(role.id,'{}',[],role),false);
    const lookup = requireLocal('./app/api/characters/matches/route.ts');
    const list = await (await lookup.POST(req('POST',{name:'小雲',images:[],aliases:[]}))).json();
    assert.deepEqual(list.matches,[{id:role.id,name:'档案',source:'library',reasons:['别名相符']}]);
    console.log('OK character alias match in owner library');
    await repo.deleteCharacter(role.id);
    console.log('OK character revisions, independent tone, stale render rejection');
  }
  const login = await requireLocal('./app/api/auth/login/route.ts').POST(
    req('POST', { email: u.email, password: process.env.DEMO_PASSWORD }),
  );
  assert.equal(login.status, 200);
  assert.equal((await requireLocal('./app/api/auth/me/route.ts').GET(req())).status, 200);
  console.log('OK auth');
  const usage = requireLocal('./app/api/usage/route.ts');
  const counts = async () => (await (await usage.GET(req())).json()).usage;
  const baseline = await counts();
  for (const engine of ['image', 'video-seedance-ark', 'lipsync-video']) {
    await db.run("INSERT INTO cost_log(id,user_id,engine,resolution,created_at) VALUES(?,?,?,'',?)", [
      crypto.randomUUID(),
      u.id,
      engine,
      new Date().toISOString(),
    ]);
  }
  const updated = await counts();
  assert.equal(updated.videoGenerations, baseline.videoGenerations + 1);
  assert.equal(updated.imageGenerations, baseline.imageGenerations + 1);
  const rollup = await requireLocal('./lib/repos/usage-rollup-repo.ts').usageRollup(db, {
    start: new Date(0).toISOString(), end: new Date().toISOString(), userId: u.id, projectId: '',
  });
  assert.equal(rollup.totals.count, 3);
  assert.equal(rollup.byEngine.length, 3);
  console.log('OK usage');
  const edit = requireLocal('./app/api/usage/budget/route.ts');
  const report = requireLocal('./app/api/usage/summary/route.ts');
  assert.equal((await edit.POST(req('POST', { capCny: 6, hardCapCny: 12 }))).status, 200);
  const edits = await Promise.all([edit.POST(req('POST', { capCny: 7 })), edit.POST(req('POST', { hardCapCny: 11 }))]);
  assert.deepEqual(edits.map(r => r.status), [200, 200]);
  assert.deepEqual(await (await edit.GET(req())).json(), { capCny: 7, hardCapCny: 11 });
  assert.equal((await edit.POST(req('POST', { capCny: 13 }))).status, 400);
  const accountReport = await (await report.GET(req())).json();
  assert.equal(accountReport.scope, 'self');
  assert.equal(accountReport.cost.totals.count, 3);
  assert.equal(accountReport.availableCny, 11);
  console.log('OK monthly summary, concurrent soft and hard cap edits');
  const { setUserBudget, assertBudget } = requireLocal('./lib/budget-enforce.ts');
  const { withBudgetHold } = requireLocal('./lib/budget-hold.ts');
  await setUserBudget(u.id, { capCny: 1 });
  let unblock;
  const blocker = new Promise(resolve => { unblock = resolve; });
  let arrived = 0;
  const results = await Promise.all(Array.from({ length: 6 }, () => withBudgetHold(async hold => {
    const result = await assertBudget({ userId: u.id, pendingCostCny: 0.45, hold });
    if (++arrived === 6) unblock();
    await blocker;
    return result.allow;
  })));
  assert.equal(results.filter(Boolean).length, 2);
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM budget_holds')).n), 0);
  await setUserBudget(u.id, { capCny: null });
  console.log('OK budget reservations across six simultaneous transactions');
  const jobs = requireLocal('./lib/repos/stage-model-job-repo.ts');
  const { row } = await jobs.openJob({ userId: u.id, requestKey: randomUUID(), prompt: 'prop', category: 'prop', grade: 'white', credits: 10 });
  await withBudgetHold(async hold => {
    assert.equal((await assertBudget({ userId: u.id, pendingCostCny: 0.7, hold })).allow, true);
    await hold.transfer(jobs.modelHoldId(row.id), new Date(Date.now() + 60000));
  });
  assert.equal(row.desktop_mode, '');
  assert.equal(row.credit_channel, 'api');
  assert.equal(Number(row.studio_quote), 0);
  assert.equal(Number(row.estimated), 0);
  await jobs.moveJob(row.id, 'submitting', 'running', { task_id: 'fixture' });
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM budget_holds')).n), 1);
  await Promise.all(Array.from({ length: 6 }, () => jobs.settleModelJob(row, 12, 0.84)));
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM budget_holds')).n), 0);
  const charge = await db.query("SELECT cost_cny FROM cost_log WHERE engine='tripo-3d' AND user_id=?", [u.id]);
  assert.equal(charge.length, 1);
  assert.equal(Number(charge[0].cost_cny), 0.84);
  const events = await db.query('SELECT basis, channel, credits FROM stage_model_credit_events WHERE job_id=?', [row.id]);
  assert.equal(events.length, 1);
  assert.equal(events[0].basis, 'reported');
  assert.equal(Number(events[0].credits), 12);
  {
    const { modelCreditLines } = requireLocal('./lib/repos/stage-credit-report.ts');
    const linked = randomUUID(), other = randomUUID();
    await db.run('UPDATE stage_model_jobs SET model_id=? WHERE id=?', [linked, row.id]);
    const credits = await modelCreditLines(db, u.id, linked, other);
    assert.deepEqual(credits.get(linked), [{ channel: 'api', basis: 'reported', amount: 12 }]);
    assert.equal(credits.has(other), false);
    assert.equal((await modelCreditLines(db, randomUUID(), linked, other)).size, 0);
    console.log('OK model comparison settlements by owner and explicit job link');
    const {modelCostReview}=requireLocal('./lib/repos/stage-credit-report.ts');
    const review=await modelCostReview(db,u.id,linked,4);
    assert.equal(review.usage.first.credits,12);
    assert.equal(review.usage.api.perShot,3);
    assert.equal(review.usage.studio.reported,null);
    assert.equal((await modelCostReview(db,u.id,linked,4,false)).usage.api.perShot,null);
    assert.equal((await modelCostReview(db,randomUUID(),linked,4)).usage.first,null);
    console.log('OK one model charge across four distinct shots');
  }
  await db.run('DELETE FROM stage_model_credit_events WHERE job_id=?', [row.id]);
  await db.run('DELETE FROM stage_model_jobs WHERE id=?', [row.id]);
  await db.run("DELETE FROM cost_log WHERE engine='tripo-3d' AND user_id=?", [u.id]);
  console.log('OK single model settlement and release across concurrent polls');


  const api = requireLocal('./app/api/projects/route.ts');
  const { id } = await (await api.POST(req('POST', { title: 'probe' }))).json();
  const ctx = { params: Promise.resolve({ id }) };
  const items = await (await api.GET(req())).json();
  assert(items.some((x) => x.id === id));
  console.log('OK projects');
  {
    const path = require('node:path'), fs = require('node:fs');
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'wc-screening-test-'));
    const source = path.join(dir, 'local-only.mp4');
    const parent = (await (await api.POST(req('POST',{title:'Screening'}))).json()).id;
    const ep = {params:Promise.resolve({id:parent})};
    try {
      const route=requireLocal('./app/api/projects/[id]/screenings/route.ts');
      const {POST:read}=requireLocal('./app/api/screening/route.ts');
      require('node:child_process').execFileSync(requireLocal('./lib/ffmpeg-bin.ts').resolveFFmpegPath(),
        ['-nostdin','-v','error','-f','lavfi','-i','color=blue:s=96x64:r=24:d=0.5','-c:v','libx264','-metadata','title=local-only',source]);
      const signed=requireLocal('./lib/serve-file-sign.ts').serveFilePathUrl(source);
      const assets=requireLocal('./lib/repos/asset-repo.ts'),rights=requireLocal('./lib/repos/asset-rights.ts');
      await assets.createAsset({projectId:parent,type:'video',name:'private',shotNumber:7,version:2,mediaUrls:[signed]});
      const [item]=(await rights.projectRights(parent,'public')).rows;
      assert.equal(await rights.setRights(parent,{...item,source:'Studio',scope:'public',expires:''}),200);
      const inventory=await (await route.GET(req(),ep)).json();
      const expires=new Date(Date.now()+60000).toISOString();
      const draft=await (await route.POST(req('POST',{refs:[inventory.choices[0].ref],expires}),ep)).json();
      assert.equal(draft.preview.clips[0].shot,7);
      const send=()=>route.PATCH(req('PATCH',{id:draft.draft}),ep);
      const issued=await Promise.all([send(),send()]);
      assert.deepEqual(issued.map(t=>t.status).sort(),[200,409]);
      const key=(await issued.find(t=>t.ok).json()).url.split('#')[1];
      const open=()=>read(new Request('http://localhost/',{method:'POST',body:JSON.stringify({key})}));
      const result=await (await open()).json();
      assert.deepEqual(result,draft.preview);
      assert(!Buffer.from(result.clips[0].video,'base64').includes('local-only'));
      assert.match(result.watermark,/^WC-[0-9]{8}\/[0-9]{4}$/);
      assert.equal(result.expires,expires);
      assert.deepEqual(Object.keys(result).sort(),['clips','episode','expires','watermark']);
      const active=(await (await route.GET(req(),ep)).json()).active;
      assert.equal(active[0].watermark,result.watermark);
      const clientFile=path.join(dir,'proxy.mp4');
      fs.writeFileSync(clientFile,Buffer.from(result.clips[0].video,'base64'));
      const pixels=require('node:child_process').execFileSync(requireLocal('./lib/ffmpeg-bin.ts').resolveFFmpegPath(),
        ['-v','error','-ss','0.25','-i',clientFile,'-vf','crop=172:36:8:8','-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
      const hasText=line=>line.filter((v,i)=>i%3===0&&v>140).length>100;
      assert(hasText(pixels.subarray(0,172*18*3)));
      assert(hasText(pixels.subarray(172*18*3)));
      console.log('OK screening watermark and UTC expiry decoded from the client proxy');
      assert.equal((await route.DELETE(req('DELETE',{id:draft.draft}),ep)).status,200);
      assert.equal((await open()).status,404);
      console.log('OK scoped screening proxy publish race and revocation');
      const notes=requireLocal('./app/api/projects/[id]/frame-notes/route.ts');
      const readNotes=async(query='')=>(await notes.GET(new Request('http://localhost/?shot=7'+query,{headers:req().headers}),ep)).json();
      const ref=(await readNotes()).choices[0].ref;
      const original=await readNotes('&ref='+ref+'&at=0.25');
      assert.equal(original.ordinal,6);
      assert.equal(original.seconds,0.25);
      const annotate=()=>notes.POST(req('POST',{ref,shot:7,ordinal:6,revision:original.revision,request:'check colour',
        area:{x:6,y:15,w:40,h:30}}),ep);
      assert.equal((await annotate()).status,201);
      require('node:child_process').execFileSync(requireLocal('./lib/ffmpeg-bin.ts').resolveFFmpegPath(),
        ['-nostdin','-v','error','-y','-f','lavfi','-i','color=red:s=96x64:r=24:d=0.5','-c:v','libx264',source]);
      assert.equal((await annotate()).status,409);
      const fresh=await readNotes('&ref='+ref+'&frame=6');
      assert.notEqual(fresh.revision,original.revision);
      assert.notEqual(fresh.image,original.image);
      const history=(await readNotes()).notes;
      assert.equal(history.length,1);
      assert.deepEqual(history[0].frame,original);
      console.log('OK frame annotation persists across in-place media replacement');
      const reviewer=await requireLocal('./lib/repos/user-repo.ts').createUser({
        email:randomUUID()+'@example.invalid',passwordHash:randomUUID(),name:'Editor'});
      await db.run("INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'editor',?)",
        [randomUUID(),parent,reviewer.id,new Date().toISOString()]);
      const changes=requireLocal('./app/api/projects/[id]/frame-reviews/route.ts');
      const note=history[0].id;
      const details=async()=> (await changes.GET(new Request('http://localhost/?note='+note,{headers:req().headers}),ep)).json();
      const assignee=(await details()).choices.find(c=>c.label.startsWith('编辑')).value;
      const patch=(action,revision,user=u)=>changes.PATCH(new Request('http://localhost/',{
        method:'PATCH',headers:{authorization:'Bearer '+requireLocal('./app/api/auth/lib.ts').signToken(user)},
        body:JSON.stringify({note,revision,action,assignee,reason:'调整色调'})}),ep);
      const race=await Promise.all([patch('return',0),patch('return',0)]);
      assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
      const checklist=requireLocal('./app/api/projects/[id]/review-changes/route.ts');
      const getChanges=async(params='')=>checklist.GET(new Request('http://localhost/?role=editor'+params,{headers:req().headers}),ep);
      const openChanges=await (await getChanges()).json();
      assert.equal(openChanges.matched,1);
      assert.equal(openChanges.preview[0].time,'00:00:00.250');
      assert.equal(openChanges.preview[0].role,'editor');
      const csv=await (await getChanges('&csv='+openChanges.revision)).text();
      assert(csv.includes('调整色调')&&csv.includes('check colour')&&!csv.includes(reviewer.id));
      const {transitionReviewStatus:move}=requireLocal('./lib/review-status.ts');
      assert((await move({projectId:parent,actorUserId:reviewer.id,toStatus:'in_review'})).ok);
      const approve=()=>move({projectId:parent,actorUserId:u.id,toStatus:'approved'});
      assert.equal((await approve()).ok,false);
      assert.equal((await patch('submit',1,reviewer)).status,200);
      assert.equal((await patch('approve',2,reviewer)).status,403);
      assert.equal((await patch('approve',2)).status,200);
      assert.deepEqual((await details()).candidate,fresh);
      assert((await approve()).ok);
      console.log('OK returned frame assignment and independent verification');
      assert.equal((await getChanges('&csv='+openChanges.revision)).status,409);
      assert.equal((await (await getChanges()).json()).total,0);
      console.log('OK review changes CSV excludes accepted frames and rejects stale download');
      assert((await move({projectId:parent,actorUserId:u.id,toStatus:'draft'})).ok);
      assert((await move({projectId:parent,actorUserId:reviewer.id,toStatus:'in_review'})).ok);
      const parallel=requireLocal('./app/api/projects/[id]/parallel-review/route.ts');
      const readTracks=async()=> (await parallel.GET(req(),ep)).json();
      const {submittedAt}=await readTracks();
      const launch=await parallel.PATCH(req('PATCH',{action:'enable',submittedAt}),ep);
      assert.equal(launch.status,200);
      const {round}=await launch.json();
      const mark=(track,status,revision=0)=>parallel.PATCH(req('PATCH',{action:'decide',submittedAt,round,track,status,revision,note:'review'}),ep);
      const decisions=await Promise.all([mark('art','approved'),mark('sound','changes'),mark('direction','approved')]);
      assert.deepEqual(decisions.map(r=>r.status),[200,200,200]);
      assert.match((await approve()).error,/声音/);
      assert.equal((await mark('sound','approved',1)).status,200);
      assert.equal((await mark('sound','changes',1)).status,409);
      assert((await approve()).ok);
      console.log('OK parallel art sound and director decision isolation');
      const confirmation=requireLocal('./app/api/projects/[id]/film-confirmation/route.ts');
      await assets.createAsset({projectId:parent,type:'final_video',name:'delivery',mediaUrls:[signed]});
      await assets.createAsset({projectId:parent,type:'script',name:'master',data:{shots:[{shotNumber:1,dialogue:'line',duration:2}]}});
      const status=async()=> (await confirmation.GET(new Request('http://localhost/',{headers:req().headers}),ep)).json();
      const inspect=await status();
      assert.equal(inspect.state,'pending');
      const sign=()=>confirmation.POST(req('POST',{revision:inspect.revision}),ep);
      const results=await Promise.all([sign(),sign()]);
      assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
      assert.equal((await status()).state,'valid');
      await requireLocal('./lib/timeline-tracks.ts').applyTrackEdits(parent,[{trackType:'subtitle',segmentKey:'subtitle-shot-1',startOffsetSec:0.5}]);
      const changed=await status();
      assert.equal(changed.state,'changed');
      assert.equal(changed.film,inspect.film);
      assert.notEqual(changed.subtitles,inspect.subtitles);
      console.log('OK film receipt concurrency and subtitle-only invalidation');
      const offboard=requireLocal('./app/api/projects/[id]/offboarding/route.ts');
      const links=requireLocal('./lib/project-share.ts');
      const legacy=await links.createProjectShareToken({projectId:parent,ownerUserId:u.id,role:'editor'});
      const queueRepo=requireLocal('./lib/repos/pipeline-job-repo.ts');
      const priorJob=await queueRepo.enqueuePipelineJob({type:'create',projectId:parent,userId:reviewer.id,payload:{}});
      await db.run("UPDATE pipeline_jobs SET state='failed' WHERE id=?",[priorJob.id]);
      assert(await queueRepo.getPipelineJob(priorJob.id,reviewer.id));
      const impact=await (await offboard.POST(req('POST',{member:reviewer.id}),ep)).json();
      assert.equal(impact.invitations,1);
      const revoke=()=>offboard.PATCH(req('PATCH',{member:reviewer.id,revision:impact.revision,revokeLinks:true}),ep);
      assert.deepEqual((await Promise.all([revoke(),revoke()])).map(x=>x.status).sort(),[200,409]);
      assert.equal(await links.projectSeat(parent,reviewer.id),null);
      assert.equal((await links.acceptProjectInvite({token:legacy.token,userId:reviewer.id})).ok,false);
      assert.equal(await queueRepo.getPipelineJob(priorJob.id,reviewer.id),null);
      assert(await queueRepo.getPipelineJob(priorJob.id));
      assert.equal((await status()).state,'changed');
      console.log('OK project offboarding races, former links and jobs denied, history retained');
      await db.run('DELETE FROM pipeline_jobs WHERE id=?',[priorJob.id]);
      await db.run('DELETE FROM users WHERE id=?',[reviewer.id]);
    } finally {
      await requireLocal('./lib/repos/project-repo.ts').deleteProjectCascade(parent,u.id);
      fs.rmSync(dir,{recursive:true,force:true});
    }
  }
  {
    const repo = requireLocal('./lib/repos/video-submission-repo.ts');
    const route = requireLocal('./app/api/projects/[id]/video-receipts/route.ts');
    const op = {projectId:id,shot:1,run:randomUUID()};
    let posts = 0;
    const submit = (scope) => repo.submitVideoOnce(scope,'private-provider',0,async () => {
      posts++;
      await repo.acceptedVideoRequest('private-task');
      throw Error('lost connection');
    });
    await assert.rejects(() => submit(op), {code:'VIDEO_SUBMISSION_PENDING'});
    const other = {...op,run:randomUUID()};
    await assert.rejects(() => submit(other), {code:'VIDEO_SUBMISSION_PENDING'});
    assert.equal(posts,1);
    const page = await route.GET(req(),ctx);
    assert.equal(page.status,200);
    const {receipts} = await page.json();
    assert.equal(receipts.length,1);
    const [row] = receipts;
    assert.ok(!JSON.stringify(receipts).includes('private-'));
    assert.ok(row.reviewable && row.accepted_at && row.receipt_digest.length===64);
    const confirm = {id:row.id,revision:row.updated_at,verified:true};
    assert.equal((await route.PATCH(new Request('http://localhost/', {method:'PATCH',body:JSON.stringify(confirm)}),ctx)).status,401);
    const verify = async (body) => (await route.PATCH(req('PATCH',body),ctx)).status;
    assert.equal(await verify({...confirm,verified:false}),400);
    assert.equal(await verify({...confirm,revision:'stale'}),409);
    assert.deepEqual((await Promise.all([verify(confirm),verify(confirm)])).sort(),[200,409]);
    await assert.rejects(() => repo.assertNoPendingVideo(op), {code:'VIDEO_SUBMISSION_PENDING'});
    await repo.assertNoPendingVideo(other);
    await db.run('DELETE FROM project_video_submissions WHERE project_id=?',[id]);
    console.log('OK video submission proof blocks duplicate requests and checks owner revision');
    const run = randomUUID();
    for (const shot of [1,2,3]) {
      const base = {provider:'private-fixture',videoUrl:'https://example.invalid/clip',upstreamId:'private-task-'+shot};
      const billingReceipt = {taskId:base.upstreamId,final:true,amount:1.25,currency:'CNY'};
      await repo.submitVideoOnce({projectId:id,shot,run},base.provider,0,async () =>
        shot===1 ? {...base,billingReceipt} : shot===2 ? {...base,estCostCny:3.75} : base);
    }
    const costPage = (await (await route.GET(req(),ctx)).json()).receipts;
    assert.deepEqual(costPage.sort((a,b)=>a.shot_number-b.shot_number).map(x=>x.cost),[
      {source:'receipt',cny:1.25},{source:'estimate',basis:'provider',cny:3.75},{source:'unknown',cny:null},
    ]);
    assert(!JSON.stringify(costPage).includes('private-'));
    assert.deepEqual(await repo.videoReceipts(randomUUID()),[]);
    await db.run('DELETE FROM project_video_submissions WHERE project_id=?',[id]);
    console.log('OK video cost evidence separates receipts estimates and unknowns');
    const migration = requireLocal('./lib/repos/video-migration-repo.ts');
    const before = await repo.submitVideoOnce({projectId:id,shot:1,run:randomUUID()},'veo',0,async () => ({
      provider:'veo',videoUrl:'https://example.invalid/clip',
    }));
    const original = await repo.videoReceipts(id);
    assert.equal(original.length,1);
    assert.equal(before.provider,'veo');
    assert.equal((await migration.migrationImpact(u.id,'veo')).find(p=>p.id===id).receipts,1);
    const change = (who) => migration.setVideoMigration(who,id,'','veo','minimax-video');
    assert.equal(await change(randomUUID()),false);
    assert.deepEqual((await Promise.all([change(u.id),change(u.id)])).sort(),[false,true]);
    const active = (await migration.migrationImpact(u.id,'veo')).find(p=>p.id===id);
    assert.deepEqual(active.active,{from:'veo',to:'minimax-video'});
    assert.equal(await migration.setVideoMigration(u.id,id,active.revision,'veo',null),true);
    assert.equal(await change(u.id),false);
    assert.deepEqual(await repo.videoReceipts(id),original);
    await db.run('DELETE FROM project_video_submissions WHERE project_id=?',[id]);
    console.log('OK project video migration keeps receipts after a concurrent change and rollback');
    const { trialReceipts } = requireLocal('./lib/repos/video-trials-repo.ts');
    for (const shot of [1,2]) {
      await repo.submitVideoOnce({projectId:id,shot,run:randomUUID()},'veo',0,async () => ({
        provider:'veo',videoUrl:'https://example.invalid/shot',upstreamId:'private-fixture',estCostCny:3.75,
      }));
    }
    await db.run("UPDATE project_video_submissions SET submitted_at='2026-01-01T00:00:00Z', updated_at='2026-01-01T00:00:07Z' WHERE project_id=?",[id]);
    const trials = await trialReceipts(u.id);
    assert.equal(trials.length,1);
    assert.equal(trials[0].elapsedMs,7000);
    assert.equal(trials[0].cost.source,'estimate');
    assert(!JSON.stringify(trials).includes('private-'));
    assert.deepEqual(await trialReceipts(randomUUID()),[]);
    await db.run('DELETE FROM project_video_submissions WHERE project_id=?',[id]);
    console.log('OK video trials isolate project owners and deduplicate matching task digests');
    {
      const inbox = requireLocal('./lib/repos/job-inbox-repo.ts');
      const jobsApi = requireLocal('./lib/repos/pipeline-job-repo.ts');
      const stale = await jobsApi.enqueuePipelineJob({type:'create',projectId:id,userId:u.id,payload:{idea:'private-idea'}});
      await db.run("UPDATE pipeline_jobs SET state='failed',attempts=1 WHERE id=?",[stale.id]);
      const active = (await inbox.listInbox(u.id)).items.find(x=>x.id==='job/'+stale.id);
      assert(active && !active.read);
      assert(!(await inbox.listInbox(randomUUID())).items.length);
      assert.equal(await inbox.saveInbox(randomUUID(),active),false);
      const change = {...active,read:true,handler:'self'};
      assert.deepEqual((await Promise.all([inbox.saveInbox(u.id,change),inbox.saveInbox(u.id,change)])).sort(),[false,true]);
      const saved = (await inbox.listInbox(u.id)).items.find(x=>x.id===active.id);
      assert(saved.read && saved.handler==='self' && saved.revision===1);
      assert.equal(await inbox.saveInbox(u.id,{...saved,read:false}),true);
      assert.equal(await jobsApi.requeueJob(stale.id,randomUUID()),false);
      assert.equal(await jobsApi.requeueJob(stale.id,u.id),true);
      assert.equal(await inbox.saveInbox(u.id,saved),false);
      await db.run('DELETE FROM pipeline_jobs WHERE id=?',[stale.id]);
      await db.run('DELETE FROM project_job_inbox WHERE project_id=?',[id]);
      console.log('OK project job inbox enforces owner revision and concurrent initial read');
      const transfer=requireLocal('./lib/repos/video-transfer-repo.ts');
      const videoAssets=requireLocal('./lib/repos/asset-repo.ts');
      const url='https://example.invalid/archive-unavailable';
      const initial=transfer.videoTransferStart(url);
      const input={projectId:id,type:'video',name:'test clip',shotNumber:720,mediaUrls:[url],videoTransfer:initial,persistentUrl:null};
      await videoAssets.upsertAsset(input);
      const seen=await transfer.videoTransfers(id,true);
      const fresh=seen.find(x=>x.shot===720);
      assert(fresh&&!fresh.canRetry&&fresh.step==='waiting');
      assert.equal(await transfer.transferVideo(id,{assetId:fresh.assetId,version:fresh.version,owner:randomUUID()}),'stale');
      const failed=JSON.stringify({...JSON.parse(initial),step:'fetch_failed'});
      await db.run('UPDATE project_assets SET video_transfer=? WHERE id=?',[failed,fresh.assetId]);
      assert((await transfer.videoTransfers(id,true)).find(x=>x.shot===720).canRetry);
      assert(!(await transfer.videoTransfers(id,false)).find(x=>x.shot===720).canRetry);
      await videoAssets.upsertAsset({...input,videoTransfer:transfer.videoTransferStart(url)});
      assert.equal(await transfer.transferVideo(id,{initial}),'stale');
      await db.run('DELETE FROM project_assets WHERE id=?',[fresh.assetId]);
      console.log('OK video transfer state survives restarts and stale downloads are rejected');
      const cutProject=randomUUID();
      const cutRoute=requireLocal('./app/api/projects/[id]/rough-cut/route.ts');
      const readCut=async()=> {
        const out=await cutRoute.GET(req(),{params:Promise.resolve({id:cutProject})});
        assert.equal(out.status,200);
        return (await out.json()).slots;
      };
      const created=new Date().toISOString();
      await db.run("INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'preview','active',?,?)",[cutProject,u.id,created,created]);
      try {
        const shots=[8,3,12].map(shotNumber=>({shotNumber,duration:4}));
        await videoAssets.createAsset({projectId:cutProject,type:'script',name:'剧本',data:{shots}});
        const clip='/api/serve-file?key='+'1'.repeat(32);
        await videoAssets.upsertAsset({projectId:cutProject,type:'video',name:'clip',shotNumber:3,mediaUrls:[clip],data:{status:'completed'}});
        assert.deepEqual((await readCut()).map(x=>[x.number,x.url]),[[8,null],[3,clip],[12,null]]);
        await db.run("UPDATE project_assets SET stale=1 WHERE project_id=? AND type='video'",[cutProject]);
        const staleSlot=(await readCut())[1];
        assert.equal(staleSlot.url,null);
        assert.equal(staleSlot.reason,'版本已变化');
      } finally {
        await db.run('DELETE FROM project_assets WHERE project_id=?',[cutProject]);
        await db.run('DELETE FROM projects WHERE id=?',[cutProject]);
      }
      console.log('OK rough cut keeps script gaps and rejects stale clips');
      const controls=requireLocal('./app/api/projects/[id]/video-control/route.ts');
      const updateControl=async body=>(await controls.PATCH(req('PATCH',body),ctx)).status;
      const readControl=async ()=>(await controls.GET(req(),ctx)).json();
      let reserved=0;
      const late={projectId:id,shot:812,run:randomUUID(),seconds:5};
      await repo.submitVideoOnce(late,'veo',0,async()=>{
        reserved++;
        await repo.acceptedVideoRequest('temporary');
        const pause={paused:true,revision:0};
        assert.deepEqual((await Promise.all([updateControl(pause),updateControl(pause)])).sort(),[200,409]);
        const page=await readControl();
        assert.equal(page.paused,true);
        assert.equal(page.estimate,1.5);
        const pending=page.rows.find(r=>r.shot_number===812);
        assert.equal(pending.status,'accepted');
        const note={id:pending.id,updated:pending.updated_at,checked:true};
        assert.equal(await updateControl({...note,note:'confirmed'}),409);
        assert.equal(await updateControl({...note,note:'requested'}),200);
        assert.equal(await updateControl({...note,note:'confirmed'}),200);
        await assert.rejects(()=>repo.submitVideoOnce({...late,shot:813},'veo',0,async()=>{reserved++;}),/暂停/);
        return {videoUrl:'https://example.invalid/done.mp4',provider:'veo',upstreamId:'temporary',estCostCny:1.43};
      });
      assert.equal(reserved,1);
      const afterPause=await readControl();
      assert.equal(afterPause.total,0);
      assert.equal(afterPause.rows[0].status,'finished');
      assert.equal(afterPause.rows[0].cancellation,'confirmed');
      assert.equal((await repo.videoReceipts(id)).find(r=>r.shot_number===812).cost.cny,1.43);
      assert.equal(await updateControl({paused:false,revision:1}),200);
      await db.run('DELETE FROM project_video_submissions WHERE project_id=?',[id]);
      await db.run('DELETE FROM project_video_controls WHERE project_id=?',[id]);
      console.log('OK video pause blocks new submissions and retains late receipts after manual cancellation notes');
      const recoveryJob=await jobsApi.enqueuePipelineJob({type:'create',projectId:id,userId:u.id,payload:{}});
      const recoveryRead=()=>jobsApi.getPipelineJob(recoveryJob.id,u.id);
      await db.run("UPDATE pipeline_jobs SET state='failed',attempts=1,last_error='取回失败' WHERE id=?",[recoveryJob.id]);
      assert.equal((await jobsApi.recoveryForJobs([await recoveryRead()])).get(recoveryJob.id).kind,'retrieve');
      assert.equal(await jobsApi.requeueJob(recoveryJob.id,u.id),false);
      await db.run("UPDATE pipeline_jobs SET last_error='连接中断' WHERE id=?",[recoveryJob.id]);
      assert.equal(await jobsApi.requeueJob(recoveryJob.id,u.id,'old'),false);
      const tryRecovery=()=>jobsApi.requeueJob(recoveryJob.id,u.id,recoveryJob.updatedAt);
      assert.deepEqual((await Promise.all([tryRecovery(),tryRecovery()])).sort(),[false,true]);
      await db.run('DELETE FROM pipeline_jobs WHERE id=?',[recoveryJob.id]);
      console.log('OK failed job recovery rejects transfers and stale updates before requeue');
      const batch=requireLocal('./lib/repos/batch-recovery-repo.ts');
      const batched=await jobsApi.enqueuePipelineJob({type:'create',projectId:id,userId:u.id,payload:{idea:'demo',videoProvider:'veo'}});
      await db.run("UPDATE pipeline_jobs SET state='failed',attempts=1,last_error='连接中断' WHERE id=?",[batched.id]);
      const preview=await batch.previewRecovery(u.id,[batched.id]);
      assert.equal(preview.rows[0].group,'ready');
      assert.equal((await jobsApi.getPipelineJob(batched.id)).state,'failed');
      const confirmBatch=()=>batch.applyRecovery(u.id,[batched.id],preview);
      const attempts=await Promise.allSettled([confirmBatch(),confirmBatch()]);
      assert.equal(attempts.filter(x=>x.status==='fulfilled'&&x.value===1).length,1);
      assert.equal(attempts.filter(x=>x.status==='rejected'&&x.reason instanceof batch.RecoveryChanged).length,1);
      await db.run('DELETE FROM pipeline_jobs WHERE id=?',[batched.id]);
      console.log('OK batch recovery previews once and only one concurrent confirmation requeues');

    }




  }
  {
    const { videoProfile, describeCandidate } = requireLocal('./lib/video-profile-server.ts');
    const { saveVideoProfile } = requireLocal('./lib/repos/video-profile-repo.ts');
    const project = requireLocal('./app/api/projects/[id]/route.ts');
    const assetRoute = requireLocal('./app/api/projects/[id]/assets/route.ts');
    const first = videoProfile([describeCandidate({ id:'hidden-provider', maxDurationSec:8 }, false).candidate], 5, false, '9:16');
    await saveVideoProfile(id, first);
    await saveVideoProfile(id, JSON.parse(JSON.stringify(first)));
    await assert.rejects(() => saveVideoProfile(id, {...first,seconds:8}));
    await saveVideoProfile(id, videoProfile([], 3, true, '16:9'));
    const list = (await (await project.GET(req(),ctx)).json()).assets.filter(a => a.type === 'video-capabilities');
    assert.equal(list.length,2);
    const original = list.find(a => a.data.run === first.run);
    assert.deepEqual(original.data, first);
    assert.ok(!JSON.stringify(list).includes('hidden-provider'));
    assert.equal((await project.PATCH(req('PATCH',{assetId:original.id,data:{}}),ctx)).status,400);
    assert.equal((await assetRoute.POST(req('POST',{type:'video-capabilities',name:'test',data:first}),ctx)).status,400);
    await db.run("DELETE FROM project_assets WHERE project_id=? AND type='video-capabilities'", [id]);
    console.log('OK video capability profiles keep distinct runs and deduplicate queue retries');
  }
  const assets = requireLocal('./app/api/projects/[id]/assets/route.ts');
  const library = requireLocal('./app/api/assets/route.ts');
  const record = await assets.POST(
    req('POST', {
      type: 'video',
      name: 'pg probe',
      data: { width: 1920, height: 1080, duration: 2 },
      mediaUrls: ['/tmp/test.mp4'],
      shotNumber: 1,
    }),
    ctx,
  );
  assert.equal(record.status, 200);
  const item = await record.json();
  assert((await (await assets.GET(req(), ctx)).json()).some((x) => x.id === item.id));
  const lookup = req();
  lookup.nextUrl = new URL('http://localhost/api/assets?type=video');
  assert((await (await library.GET(lookup)).json()).some((x) => x.id === item.id));
  const jy = requireLocal('./app/api/projects/[id]/export-jianying/route.ts');
  const draft = await jy.GET(lookup, ctx);
  assert.equal(draft.status, 200);
  assert.equal((await draft.json()).materials.videos[0].width, 1920);
  console.log('OK assets + Jianying');
  {
    const timeline = requireLocal('./app/api/projects/[id]/timeline/route.ts');
    await requireLocal('./lib/repos/asset-repo.ts').createAsset({
      projectId: id, type: 'script', name: '剧本',
      data: { shots: [1, 2].map(shotNumber => ({ shotNumber, duration: 4 })) },
    });
    const before = await (await timeline.GET(req(), ctx)).json();
    assert.ok(before.revision);
    const update = {
      revision: before.revision, shotOrder: [2, -1, -2, 1],
      insertions: [{ temp: -1, description: 'A' }, { temp: -2, description: 'B' }],
    };
    assert.equal((await timeline.POST(req('POST', update), ctx)).status, 200);
    const after = await (await timeline.GET(req(), ctx)).json();
    assert.equal(after.shots[3].shotId, before.shots[0].shotId);
    assert.equal((await db.get('SELECT shot_number FROM project_assets WHERE id=?', [item.id])).shot_number, 4);
    assert.equal((await timeline.POST(req('POST', update), ctx)).status, 409);
    console.log('OK timeline insertion and stale writer');
  }
  {
    const {createProject,deleteProjectCascade}=requireLocal('./lib/repos/project-repo.ts');
    const timeline=requireLocal('./app/api/projects/[id]/timeline/route.ts');
    const projectId=(await createProject({userId:u.id,title:'caption timing'})).id;
    const context={params:Promise.resolve({id:projectId})};
    await requireLocal('./lib/repos/asset-repo.ts').createAsset({projectId,type:'script',name:'剧本',
      data:{shots:[{shotNumber:1,shotId:'stable',duration:4,dialogue:'原文'}]}});
    const read=async()=> (await timeline.GET(req(),context)).json();
    const save=(data,text)=>timeline.POST(req('POST',{revision:data.revision,captionRevision:data.captionRevision,
      shotOrder:[1],trackEdits:[{trackType:'subtitle',segmentKey:'subtitle-shot-1',customText:text}]}),context);
    const current=await read();
    assert.equal((await save(current,'一\n二')).status,200);
    const after=await read();
    assert.equal(after.tracks.subtitle[0].label,'一\n二');
    assert.notEqual(current.captionRevision,after.captionRevision);
    assert.equal((await save({...after,captionRevision:current.captionRevision},'stale')).status,409);
    assert.equal((await read()).tracks.subtitle[0].label,'一\n二');
    await deleteProjectCascade(projectId,u.id);
    console.log('OK caption-only updates preserve line breaks and reject stale track edits');
  }
  {
    const { createProject, deleteProjectCascade } = requireLocal('./lib/repos/project-repo.ts');
    const { createAsset, listAssetsByType } = requireLocal('./lib/repos/asset-repo.ts');
    const voice = requireLocal('./app/api/projects/[id]/voice-overrides/route.ts');
    const projectId = (await createProject({ userId: u.id, title: 'voice sheet' })).id;
    const context = { params: Promise.resolve({ id: projectId }) };
    const read = () => voice.GET(new Request('http://localhost/?plan=1', {headers: req().headers}), context);
    try {
      await createAsset({projectId, type:'voice-cast', name:'voice-cast', data:{cast:{阿雨:'original'}}});
      await createAsset({projectId, type:'script', name:'剧本', data:{shots:[
        {shotNumber:1, characters:['旁白'], dialogue:'天黑了。'},
        {shotNumber:2, characters:['阿雨'], dialogue:'我们走。', duration:1, shotSize:'CU', scriptSource:{scene:3}}
      ]}});
      const {sheet} = await (await read()).json();
      assert.equal(sheet.rows[1].automatic, 'original');
      assert.deepEqual(sheet.rows[1].uses, [{shot:2, scene:3, language:'zh'}]);
      assert.equal((await listAssetsByType(projectId,'voice-overrides')).length,0);
      const write = value => voice.POST(req('POST',{overrides:{阿雨:value},revision:sheet.revision}),context);
      const race = await Promise.all([write('first'),write('second')]);
      assert.deepEqual(race.map(x=>x.status).sort(),[200,409]);
      const current = await (await read()).json();
      assert.equal(current.sheet.rows[1].automatic,'original');
      assert(['first','second'].includes(current.overrides.阿雨));
      assert.equal((await listAssetsByType(projectId,'voice-overrides')).length,1);
      assert.deepEqual(JSON.parse((await listAssetsByType(projectId,'voice-cast'))[0].data).cast, {阿雨:'original'});
      console.log('OK voice assignment read-only preview, cast stability and concurrent overrides');
      const dictionary = requireLocal('./app/api/projects/[id]/pronunciation/route.ts');
      const fetchDictionary = async () => (await dictionary.GET(req(),context)).json();
      const empty = await fetchDictionary();
      assert.deepEqual(empty.entries, []);
      const entries=[{word:'天黑',reading:'天黑',region:'示例',example:'天黑了。'}];
      const submit=reading=>dictionary.POST(req('POST',{entries:[{...entries[0],reading}],revision:empty.revision}),context);
      const results=await Promise.all([submit('天黑'),submit('添黑')]);
      assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
      assert.equal((await fetchDictionary()).entries.length,1);
      assert.equal((await listAssetsByType(projectId,'pronunciation')).length,1);
      console.log('OK project pronunciation, protected overlapping edits');
      const version=await fetchDictionary();
      const decide=(action,revision)=>dictionary.PATCH(req('PATCH',{revision,decision:{action,word:'天黑',category:'方言段落',startMs:0,endMs:300}}),context);
      const approvals=await Promise.all([decide('confirm',version.revision),decide('confirm',version.revision)]);
      assert.deepEqual(approvals.map(r=>r.status).sort(),[200,409]);
      const confirmed=await fetchDictionary();
      assert.equal(confirmed.approved[0].word,'天黑');
      assert.equal((await dictionary.POST(req('POST',{entries:[],revision:confirmed.revision}),context)).status,409);
      assert.equal((await decide('unlock',confirmed.revision)).status,200);
      assert.deepEqual((await fetchDictionary()).approved,[]);
      console.log('OK pronunciation approval protects the word until explicitly unlocked');

      const manual = requireLocal('./app/api/projects/[id]/manual-dialogue/route.ts');
      assert.equal((await manual.POST(req('POST',{}),context)).status,422);
      const readManual = new Request('http://localhost/?shot=1',{headers:req().headers});
      assert.equal((await manual.GET(readManual,context)).status,409);
      assert.equal((await listAssetsByType(projectId,'shot-audio-take')).length,0);
      console.log('OK manual dialogue refuses missing consent or original recording');
      const previousMock = process.env.MOCK_ENGINES;
      try {
        process.env.MOCK_ENGINES='1';
        const audition = requireLocal('./app/api/projects/[id]/voice-audition/route.ts');
        const board = async () => (await audition.GET(new Request('http://localhost/?shot=1',{headers:req().headers}),context)).json();
        const initial = await board();
        assert.equal(initial.line.demo,true);
        assert.equal(initial.current.length,0);
        const generate = () => audition.POST(req('POST',{voice:'young_female_cn',shot:1,emotion:'中性',
          authorized:true,revision:initial.line.revision}),context);
        const concurrent = await Promise.all([generate(),generate()]);
        assert.equal(concurrent.filter(x=>x.status===201).length,1);
        assert(concurrent.every(x=>[200,201,409].includes(x.status)));
        assert.equal((await generate()).status,200);
        assert.equal((await board()).current[0].state,'ready');
        assert.equal((await listAssetsByType(projectId,'voice-audition')).length,1);
        assert.equal((await listAssetsByType(projectId,'shot-audio')).length,0);
        console.log('OK voice audition lock, demo cache replay and active take isolation');
        const review = requireLocal('./app/api/projects/[id]/lipsync/route.ts');
        const { projectRights,setRights }=requireLocal('./lib/repos/asset-rights.ts');
        const lips = async () => (await (await review.GET(req(),context)).json()).targets;
        await createAsset({projectId,type:'storyboard',shotNumber:2,name:'单人',
          mediaUrls:['https://example.invalid/face.png'],data:{}});
        await createAsset({projectId,type:'shot-audio',shotNumber:2,name:'配音',
          mediaUrls:['https://example.invalid/voice.wav'],data:{speaker:'阿雨',text:'我们走。',durationSec:.83}});
        const [narration,closeUp]=await lips();
        assert.equal(narration.view,'旁白或画外音');
        assert.equal(closeUp.view,'特写');
        assert.equal(closeUp.problems.length,2);
        for(const r of (await projectRights(projectId,'internal')).rows.filter(r=>r.shot===2)){
          assert.equal(await setRights(projectId,{...r,scope:'internal',source:'原创',expires:''}),200);
        }
        const afterRights=(await lips())[1];
        assert.deepEqual(afterRights.problems,[]);
        assert.notEqual(afterRights.revision,closeUp.revision);
        console.log('OK lip review isolates offscreen voice and binds authorized media slots');
        const mix = requireLocal('./app/api/projects/[id]/dialogue-mix/route.ts');
        const report=await (await mix.GET(req(),context)).json();
        assert.equal(report.edit,true);
        assert(report.problems.length>0);
        assert.equal((await mix.POST(req('POST',{action:'undo',revision:report.revision}),context)).status,409);
        assert.equal((await mix.POST(req('POST',{action:'listen',revision:report.revision,ref:'bad',settings:{}}),context)).status,400);
        assert.equal((await listAssetsByType(projectId,'mix-automation')).length,0);
        const isolated=(await createProject({userId:u.id,title:'mix notes'})).id;
        try {
          const here={params:Promise.resolve({id:isolated})};
          const readMix=async()=> (await (await mix.GET(req(),here)).json());
          const postMix=body=>mix.POST(req('POST',body),here);
          await createAsset({projectId:isolated,type:'script',name:'script',data:{shots:[{shotNumber:1,duration:2,dialogue:'停。'}]}});
          const mediaUrls=['/api/serve-file?key=example.wav'];
          await createAsset({projectId:isolated,type:'shot-audio',shotNumber:1,name:'line',data:{text:'停。',durationSec:1},mediaUrls});
          await createAsset({projectId:isolated,type:'sfx',shotNumber:1,name:'bed',data:{},mediaUrls});
          for(const r of (await projectRights(isolated,'internal')).rows)
            assert.equal(await setRights(isolated,{...r,scope:'internal',source:'原创',expires:''}),200);
          const initial=await readMix();
          assert.deepEqual(initial.problems,[]);
          const save={action:'save',ref:initial.tracks[0].ref,settings:requireLocal('./lib/project-mix.ts').mixDefaults,revision:initial.revision};
          const writes=await Promise.all([postMix(save),postMix(save)]);
          assert.deepEqual(writes.map(r=>r.status).sort(),[200,409]);
          const updated=await readMix();
          assert.equal(updated.saved.dropDb,10);
          assert.equal((await postMix({action:'undo',revision:updated.revision})).status,200);
          assert.equal((await readMix()).saved,null);
          assert.equal((await listAssetsByType(isolated,'sfx')).length,1);
          const stems=requireLocal('./app/api/projects/[id]/audio-stems/route.ts');
          const listing=await stems.GET(req(),here);
          assert.equal(listing.status,200);
          const offer=await listing.json();
          assert.equal(offer.sources.length,2);
          assert(offer.captions);
          const selected=offer.sources.map(a=>a.ref);
          const body={revision:offer.revision,language:'yue',purpose:'internal',selected};
          assert.equal((await stems.POST(req('POST',{...body,purpose:'public'}),here)).status,409);
          const out=await stems.POST(req('POST',body),here);
          assert.equal(out.status,200);
          assert.equal(out.headers.get('X-Stem-Count'),'0');
          const archive=require('fflate').unzipSync(new Uint8Array(await out.arrayBuffer()));
          assert.deepEqual(Object.keys(archive).sort(),['README.txt','manifest.json','subtitles.srt']);
          console.log('OK audio stems protect purpose and list absent audio without creating silence');
        } finally {await deleteProjectCascade(isolated,u.id);}
        console.log('OK mix concurrent saves and undo preserve authorized sources');
        const meter=requireLocal('./app/api/projects/[id]/audio-measure/route.ts');
        const audioItems=(await (await meter.GET(req(),context)).json()).tracks;
        assert(audioItems.some(t=>t.kind==='shot-audio' && t.shot===2 && t.issue.includes('本机')));
        const selected=audioItems.find(t=>t.kind==='shot-audio');
        assert.equal((await meter.POST(req('POST',selected),context)).status,422);
        assert.equal((await meter.POST(req('POST',{...selected,revision:'old'}),context)).status,409);
        console.log('OK audio measure tracks reject external files and stale snapshots');
        {
          const trim=requireLocal('./app/api/projects/[id]/clip-trim/route.ts');
          await createAsset({projectId,type:'video',shotNumber:22,name:'片段',
            mediaUrls:['https://example.invalid/clip.mp4'],data:{}});
          const {items}=await (await trim.GET(req(),context)).json();
          const shot=items.find(x=>x.shot===22);
          assert(shot.issue.includes('本机'));
          assert(!JSON.stringify(items).includes('example.invalid'));
          const input={...shot,purpose:'internal',action:'preview'};
          assert.equal((await trim.POST(req('POST',input),context)).status,422);
          assert.equal((await trim.POST(req('POST',{...input,purpose:'commercial'}),context)).status,409);
          const proxyInput={...input,action:'proxy',stamp:'stale'};
          assert.equal((await trim.POST(req('POST',proxyInput),context)).status,422);
          assert.equal((await trim.POST(req('POST',{...proxyInput,revision:'old'}),context)).status,409);
          console.log('OK clip proxies recheck remote sources and revision without fetching');
          const speed=requireLocal('./lib/repos/clip-speed.ts');
          const clipInfo={frames:48,rate:'24/1',sound:true,stamp:'local-fixture'};
          const plan={audio:'follow',points:[{frame:0,speed:1},{frame:12,speed:0.5},{frame:36,speed:2}]};
          const savedSpeed=await speed.storeSpeed(projectId,u.id,shot.ref,clipInfo,'',plan);
          assert.deepEqual((await speed.speedSnapshot(projectId,shot.ref,clipInfo.stamp)).plan,plan);
          assert.equal((await speed.speedSnapshot(projectId,shot.ref,'replaced')).changed,true);
          await assert.rejects(speed.storeSpeed(projectId,u.id,shot.ref,clipInfo,'',plan),e=>e.status===409);
          const changedSpeed=await speed.storeSpeed(projectId,u.id,shot.ref,clipInfo,savedSpeed.revision,{...plan,audio:'mute'});
          assert.notEqual(changedSpeed.revision,savedSpeed.revision);
          console.log('OK clip speed settings respect revisions and changed media');
          const transitionInput={...input,stamp:'stale',action:'join',right:{...shot,stamp:'stale'},join:{left:{start:0,end:1},right:{start:0,end:1},frames:6,choice:'hold'}};
          assert.equal((await trim.POST(req('POST',transitionInput),context)).status,400);
          assert.equal((await trim.POST(req('POST',{...transitionInput,right:{...transitionInput.right,ref:'unknown'}}),context)).status,422);
          console.log('OK transition checks prevent identical slots and non-local source reads');
          console.log('OK shot trim rejects remote media and stale permission scope without fetching');
        }
      } finally {
        if(previousMock===undefined) delete process.env.MOCK_ENGINES;
        else process.env.MOCK_ENGINES=previousMock;
      }
    } finally {
      await deleteProjectCascade(projectId,u.id);
    }
  }
  {
    const { createProject, deleteProjectCascade } = requireLocal('./lib/repos/project-repo.ts');
    const { createAsset, listAssetsByType, listProjectAssets } = requireLocal('./lib/repos/asset-repo.ts');
    const { saveEdition, readEditions } = requireLocal('./lib/repos/editions.ts');
    const { saveFilmDraft, listFilmVersions } = requireLocal('./lib/repos/film-version-repo.ts');
    const { id } = await createProject({ userId: u.id, title: 'Private film vs shared translation' });
    const line = (dialogue) => ({ shots: [{ shotNumber: 1, dialogue }] });
    const original = line('开始吧。');
    const shared = line('Let us begin.');
    const readShared = async () => {
      const aliases = (await listAssetsByType(id, 'script')).filter((r) => r.name === 'script-en');
      assert.equal(aliases.length, 1);
      assert.deepEqual(JSON.parse(aliases[0].data).shots[0].dialogue, shared.shots[0].dialogue);
      return aliases[0];
    };
    try {
      await createAsset({ projectId: id, type: 'script', name: 'script', data: original });
      const [entry] = await Promise.all([
        saveEdition(id, u.id, 'en', { kind: 'generate', original, translated: shared, apply: false }),
        saveFilmDraft(id, 'en', original, line('First private render')),
      ]);
      await readShared();
      const draft = await readEditions(id, u.id);
      await Promise.all([
        saveFilmDraft(id, 'en', original, line('Second private render')),
        saveEdition(id, u.id, 'en', { kind: 'finalize', revision: draft.revision, edition: entry.edition }),
      ]);
      const locked = await readShared();
      const approved = await readEditions(id, u.id);
      await Promise.all(['Third', 'Fourth'].map((text) => saveFilmDraft(id, 'en', original, line(text))));
      assert.deepEqual(await readShared(), locked);
      assert.deepEqual(await readEditions(id, u.id), approved);
      assert.equal((await listFilmVersions(id, original)).length, 4);
      assert.equal((await listProjectAssets(id)).some((r) => ['localized_film', 'language-editions'].includes(r.type)), false);
      console.log('OK concurrent private film drafts preserve shared language approval and alias');
    } finally {
      await deleteProjectCascade(id, u.id);
    }
  }
  {
    const { createProject, deleteProjectCascade } = requireLocal('./lib/repos/project-repo.ts');
    const { createAsset, updateAssetBySelector, listAssetsByType } = requireLocal('./lib/repos/asset-repo.ts');
    const { saveEdition } = requireLocal('./lib/repos/editions.ts');
    const { GET, PATCH } = requireLocal('./app/api/projects/[id]/localize/route.ts');
    const { id } = await createProject({ userId: u.id, title: 'language history' });
    const ctx={params:Promise.resolve({id})};
    try {
      const original={shots:[{shotId:'start',shotNumber:1,dialogue:'停下。',narration:'下雨了。'}]};
      await createAsset({projectId:id,type:'script',name:'script',data:original});
      const save=async (lang,dialogue,narration)=>saveEdition(id,u.id,lang,{kind:'generate',original,
        translated:{shots:[{shotId:'start',shotNumber:1,dialogue,narration}]},apply:false});
      const [en,ja]=await Promise.all([save('en','Stop.','It begins to rain.'),save('ja','止まって。','雨が降り始めた。')]);
      const read=async()=> (await GET(req(),ctx)).json();
      const approve=(language,edition,revision)=>PATCH(req('PATCH',{action:'finalize',language,edition,revision}),ctx);
      const first=await read();
      assert.equal(first.editions.length,2);
      const { listProjectAssets } = requireLocal('./lib/repos/asset-repo.ts');
      const assetsRoute = requireLocal('./app/api/projects/[id]/assets/route.ts');
      assert.equal((await listAssetsByType(id,'language-editions')).length,2);
      assert.deepEqual((await listProjectAssets(id)).map(r=>r.type),['script','script','script']);
      const visible = await (await assetsRoute.GET(req(),ctx)).json();
      assert.deepEqual(visible.map(r=>r.type),['script','script','script']);
      assert.equal((await assetsRoute.POST(req('POST',{type:' LANGUAGE-EDITIONS ',name:'ignored'}),ctx)).status,400);
      console.log('OK private translation history remains separate from project assets');
      const race=await Promise.all([approve('en',en.edition,first.revision),approve('en',en.edition,first.revision)]);
      assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
      assert.equal((await approve('ja',ja.edition,(await read()).revision)).status,200);
      await save('en','Wait.','It starts to rain.');
      const work=(await listAssetsByType(id,'script')).find(r=>r.name==='script-en');
      assert.equal(JSON.parse(work.data).shots[0].dialogue,'Stop.');
      await updateAssetBySelector(id,{type:'script',name:'script'},{data:{shots:[{...original.shots[0],dialogue:'快走。'}]}});
      const updated=await read();
      assert.equal(updated.editions.filter(e=>e.active).length,2);
      assert(updated.editions.every(e=>e.lines.filter(l=>l.issue).length===1));
      console.log('OK language editions isolate approvals and revision conflicts across two languages');
      const revise=()=>PATCH(req('PATCH',{action:'revise',edition:en.edition,language:'en',revision:updated.revision,
        change:{key:'s:start/dialogue',source:'快走。',segments:['Go.','Hurry.']}}),ctx);
      const edits=await Promise.all([revise(),revise()]);
      assert.deepEqual(edits.map(r=>r.status).sort(),[200,409]);
      const response=await edits.find(r=>r.status===200).json();
      const revised=await read();
      const newer=revised.editions.find(e=>e.id===response.edition);
      assert.equal(newer.parent,en.edition);
      assert.equal(newer.active,false);
      assert.equal(newer.lines[0].target,'Go.\nHurry.');
      assert.equal(newer.lines[0].key,'s:start/dialogue');
      const working=async()=>JSON.parse((await listAssetsByType(id,'script')).find(r=>r.name==='script-en').data);
      assert.equal((await working()).shots[0].dialogue,'Stop.');
      assert.equal((await approve('en',newer.id,revised.revision)).status,200);
      assert.equal((await working()).shots[0].dialogue,'Go.\nHurry.');
      console.log('OK bilingual manual revision retains source keys and waits for explicit approval');
      {
        const reviews=requireLocal('./app/api/projects/[id]/culture-review/route.ts');
        const queue=async()=> (await reviews.GET(req(),ctx)).json();
        const patch=(revision,data)=>reviews.PATCH(req('PATCH',{revision,edition:newer.id,...data}),ctx);
        const first=await queue();
        assert.equal(first.entries.find(x=>x.lang==='ja').outdated,true);
        const item={key:'s:start/dialogue',category:'idiom'};
        const assign=()=>patch(first.revision,{...item,action:'assign',assignee:'owner',question:'Is this idiomatic?'});
        const concurrent=await Promise.all([assign(),assign()]);
        assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
        const answered=await patch((await queue()).revision,{...item,action:'resolve',verdict:'pass',comment:'Reviewed.'});
        assert.equal(answered.status,200);
        assert.equal((await patch((await answered.json()).revision,{action:'approve'})).status,200);
        assert.equal((await queue()).entries.find(x=>x.lang==='en').ready,true);
        assert.equal((await read()).editions.some(row=>row.review),false);
        console.log('OK culture review serializes assignments and approves only the current translated script');
        const files=requireLocal('./app/api/projects/[id]/language-package/route.ts');
        const delivery=await files.GET(req(),ctx);
        assert.equal(delivery.status,200);
        const sheet=await delivery.json();
        assert.equal(sheet.editions.length,2);
        assert.deepEqual(sheet.editions.find(x=>x.lang==='ja').dialogue,[]);
        assert.equal(sheet.editions.find(x=>x.lang==='ja').review,'outdated');
        assert.equal(sheet.editions.find(x=>x.lang==='en').review,'approved');
        assert.deepEqual(sheet.editions.find(x=>x.lang==='en').dialogue,['Go.\nHurry.']);
        assert(!JSON.stringify(sheet).includes('Reviewed.'));
        console.log('OK language package separates stale languages and excludes reviewer notes');
      }
      const terms = requireLocal('./app/api/projects/[id]/address-terms/route.ts');
      const { readAddressBook, writeAddressBook } = requireLocal('./lib/repos/address-terms.ts');
      const spoken={...original.shots[0],dialogue:'高老师，等一下。',speaker:'遥',scriptSource:{scene:2}};
      await updateAssetBySelector(id,{type:'script',name:'script'},{data:{shots:[spoken]}});
      const initial=await readAddressBook(id,u.id,'ja');
      assert.equal(initial.lines[0].speaker,'遥');
      const rule={speaker:'遥',listener:'高桥',aliases:['高老师'],relationship:'师生',scene:2,address:'高橋先生'};
      const saves=await Promise.allSettled(['高橋先生','先生'].map(address=>
        writeAddressBook(id,u.id,'ja',initial.revision,[{...rule,address}])));
      assert.equal(saves.filter(v=>v.status==='fulfilled').length,1);
      assert.equal(saves.find(v=>v.status==='rejected').reason.status,409);
      const request=req();
      const readReq=new Request('http://localhost/address-terms?language=ja',{headers:request.headers});
      const book=await (await terms.GET(readReq,ctx)).json();
      assert.equal(book.entries[0].scene,2);
      assert.deepEqual((await readAddressBook(id,u.id,'en')).entries,[]);
      assert.equal((await listProjectAssets(id)).some(r=>r.type==='address-terms'),false);
      const cleared=await writeAddressBook(id,u.id,'ja',book.revision,[]);
      assert.deepEqual(cleared.entries,[]);
      console.log('OK scope forms of address by speaker, language and scene, reject concurrent writes');
    } finally { await deleteProjectCascade(id,u.id); }
  }
  {
    const { createProject, deleteProjectCascade } = requireLocal('./lib/repos/project-repo.ts');
    const copy = await createProject({ userId: u.id, title: 'visual cast' });
    const timeline = requireLocal('./app/api/projects/[id]/timeline/route.ts');
    const context = { params: Promise.resolve({ id: copy.id }) };
    const { createAsset, listAssetsByType } = requireLocal('./lib/repos/asset-repo.ts');
    const shot = { shotNumber: 1, characters: ['A','B'], voiceId: 'speaker-A', dialogue: 'A: hello' };
    await createAsset({ projectId: copy.id, type: 'script', name: '剧本', data: { shots: [shot] } });
    const { revision, shots } = await (await timeline.GET(req(), context)).json();
    const pair = {left: 'B', right: 'A'};
    const bind = { revision, blocking: { shotId: shots[0].shotId, pair } };
    assert.equal((await timeline.POST(req('POST', bind), context)).status, 200);
    assert.equal((await timeline.POST(req('POST', bind), context)).status, 409);
    const [stored] = await listAssetsByType(copy.id, 'script');
    assert.deepEqual(JSON.parse(stored.data).shots[0], { ...shot, shotId: shots[0].shotId, screenPair: pair });
    const known = await requireLocal('./lib/character-refs.ts').loadShotCast(copy.id, 1);
    assert.deepEqual(known.names, ['B','A']);
    assert(await deleteProjectCascade(copy.id, u.id));
    console.log('OK two-person screen binding preserves speakers and uses visual order');
  }
  {
    const {createProject,deleteProjectCascade}=requireLocal('./lib/repos/project-repo.ts');
    const {createAsset}=requireLocal('./lib/repos/asset-repo.ts');
    const timeline=requireLocal('./app/api/projects/[id]/timeline/route.ts');
    const copy=await createProject({userId:u.id,title:'priority'});
    const context={params:Promise.resolve({id:copy.id})};
    const characters=['A','B','C','D'];
    await createAsset({projectId:copy.id,type:'script',name:'剧本',data:{shots:[{shotNumber:1,characters}]}});
    for(const name of characters) await createAsset({projectId:copy.id,type:'character',name,mediaUrls:['https://example.invalid/'+name+'.png']});
    const {NextRequest}=requireLocal('next/server');
    const read=async()=> (await timeline.GET(new NextRequest('http://localhost/api/projects/'+copy.id+'/timeline?castPreview=1',{headers:req().headers}),context)).json();
    const {revision,shots}=await read();
    const priority={shotId:shots[0].shotId,order:['D','C','B','A']};
    assert.deepEqual(shots[0].preview.board.sent,['A','B','C']);
    assert.equal((await timeline.POST(req('POST',{revision,priority}),context)).status,200);
    assert.equal((await timeline.POST(req('POST',{revision,priority}),context)).status,409);
    assert.deepEqual((await read()).shots[0].preview.board.sent,['D','C','B']);
    assert(await deleteProjectCascade(copy.id,u.id));
    console.log('OK role reference priority, capacity and stale write');
  }
  {
    const { createProject, deleteProjectCascade } = requireLocal('./lib/repos/project-repo.ts');
    const { createAsset } = requireLocal('./lib/repos/asset-repo.ts');
    const { reviewFrames, saveCastReview, loadReviewExclusions } = requireLocal('./lib/repos/cast-review.ts');
    const copy = await createProject({ userId:u.id, title:'drift' });
    await createAsset({projectId:copy.id,type:'script',name:'剧本',data:{shots:[{shotNumber:1,characters:['A']}]}});
    await createAsset({projectId:copy.id,type:'storyboard',name:'board',shotNumber:1,mediaUrls:['https://example.invalid/a.png'],data:{fromCandidate:'A'}});
    const [f] = await reviewFrames(copy.id);
    const change = {id:f.id, revision:f.revision, name:'A', face:true, costume:false};
    assert.deepEqual((await Promise.all([saveCastReview(copy.id,change),saveCastReview(copy.id,change)])).sort(),[200,409]);
    assert.equal((await loadReviewExclusions(copy.id)).allowsShot(1),false);
    const [latest] = await reviewFrames(copy.id);
    assert.equal(await saveCastReview(copy.id,{...change,revision:latest.revision,face:false}),200);
    assert.equal((await loadReviewExclusions(copy.id)).allowsShot(1),true);
    assert(await deleteProjectCascade(copy.id,u.id));
    console.log('OK cast drift concurrent decisions and reset');
  }
  {
    const {createProject,deleteProjectCascade}=requireLocal('./lib/repos/project-repo.ts');
    const {createAsset,updateAsset}=requireLocal('./lib/repos/asset-repo.ts');
    const {projectRights,setRights}=requireLocal('./lib/repos/asset-rights.ts');
    const copy=await createProject({userId:u.id,title:'editorial clearance'});
    const media=await createAsset({projectId:copy.id,type:'character',name:'A',mediaUrls:['https://example.invalid/a.png']});
    const report=()=>projectRights(copy.id,'public');
    const [row]=(await report()).rows;
    assert.equal(row.state,'missing');
    const grant={...row,source:'Studio',scope:'commercial',expires:''};
    assert.deepEqual((await Promise.all([setRights(copy.id,grant),setRights(copy.id,grant)])).sort(),[200,409]);
    assert.equal((await report()).pending,0);
    assert.equal((await report()).rows[0].source,undefined);
    assert.equal(await setRights(copy.id,{...grant,revision:1,expires:'2001-01-01'}),200);
    assert.equal((await report()).rows[0].state,'expired');
    await updateAsset(media.id,{mediaUrls:['https://example.invalid/b.png']});
    assert.equal((await report()).rows[0].state,'changed');
    assert(await deleteProjectCascade(copy.id,u.id));
    assert.equal(await db.get('SELECT project_id FROM project_asset_rights WHERE project_id=?',[copy.id]),null);
    console.log('OK rights registration concurrency, expiry, privacy, replacement and cascade');
  }
  {
    const {createProject,deleteProjectCascade}=requireLocal('./lib/repos/project-repo.ts');
    const {createAsset}=requireLocal('./lib/repos/asset-repo.ts');
    const {projectRights,setRights}=requireLocal('./lib/repos/asset-rights.ts');
    const {readBrands,saveBrand,brandEndCard}=requireLocal('./lib/repos/brand-kits.ts');
    const {id}=await createProject({userId:u.id,title:'brand kit'});
    for(const name of ['mark','font']){
      await createAsset({projectId:id,type:'prop',name,mediaUrls:['https://example.invalid/'+name+'.png']});
    }
    const rights=async()=>(await projectRights(id,'commercial')).rows;
    for(const row of await rights())assert.equal(await setRights(id,{...row,source:'Studio',scope:'commercial',expires:''}),200);
    const [mark,license]=await rights();
    const spec={client:'studio',brand:'one',product:'pack',color:'#998877',font:'example',revision:0,mark,license};
    const initial=await Promise.all([saveBrand(id,spec),saveBrand(id,spec)]);
    assert.equal(initial.filter(Boolean).length,1);
    const pick=initial.find(Boolean);
    assert.deepEqual(await brandEndCard(id,pick),{title:'one',slogan:'pack',accentColor:'#998877'});
    const updated=await Promise.all(['#123123','#321321'].map(color=>saveBrand(id,{...spec,...pick,color})));
    assert.equal(updated.filter(Boolean).length,1);
    assert.equal(await brandEndCard(id,pick),null);
    assert.equal(await setRights(id,{...license,source:'Studio',expires:'2000-01-01'}),200);
    assert.equal((await readBrands(id)).kits[0].ready,false);
    assert.equal(await brandEndCard(id,updated.find(Boolean)),null);
    assert(await deleteProjectCascade(id,u.id));
    assert.equal(await db.get('SELECT kit_id FROM project_brand_kits WHERE project_id=?',[id]),null);
    console.log('OK brand kit version, concurrent updates, expiry and cascade');
  }
  {
    const {createProject,deleteProjectCascade}=requireLocal('./lib/repos/project-repo.ts');
    const {createAsset}=requireLocal('./lib/repos/asset-repo.ts');
    const {projectRights,setRights}=requireLocal('./lib/repos/asset-rights.ts');
    const {saveBrand}=requireLocal('./lib/repos/brand-kits.ts');
    const {editFactSheet,readFactSheet,approvedDescription}=requireLocal('./lib/repos/product-facts.ts');
    const {id}=await createProject({userId:u.id,title:'product facts'});
    for(const name of ['mark','font','source'])await createAsset({projectId:id,type:'prop',name,mediaUrls:['https://example.invalid/'+name+'.png']});
    const rows=async()=>(await projectRights(id,'commercial')).rows;
    for(const row of await rows())assert.equal(await setRights(id,{...row,source:'Test',scope:'commercial',expires:''}),200);
    const [mark,license,proof]=await rows();
    const kit=await saveBrand(id,{client:'test',brand:'one',product:'large',color:'#998877',font:'example',revision:0,mark,license});
    const save=data=>editFactSheet(id,kit.id,u.id,{kitRevision:kit.revision,...data});
    const data={revision:0,action:'save',kind:'parameter',scope:'large',text:'300 ml',proof};
    assert.deepEqual((await Promise.all([save(data),save(data)])).sort(),[200,409]);
    const sheet=await readFactSheet(id,kit,true,true);
    const approve={revision:1,action:'approve',id:sheet.rows[0].id};
    assert.deepEqual((await Promise.all([save(approve),save(approve)])).sort(),[200,409]);
    assert.equal((await approvedDescription(id,kit,60)).description,'300 ml（large）');
    assert.equal(await save({...approve,revision:2,action:'withdraw'}),200);
    assert.equal((await approvedDescription(id,kit,60)).description,'');
    assert(await deleteProjectCascade(id,u.id));
    assert.equal(await db.get('SELECT kit_id FROM project_fact_sheets WHERE project_id=?',[id]),null);
    console.log('OK product facts concurrent save and approval, withdrawal and cascade');
  }
  {
    const {createProject,deleteProjectCascade}=requireLocal('./lib/repos/project-repo.ts');
    const {createAsset}=requireLocal('./lib/repos/asset-repo.ts');
    const {projectRights,setRights}=requireLocal('./lib/repos/asset-rights.ts');
    const {saveBrand}=requireLocal('./lib/repos/brand-kits.ts');
    const {protectProduct,readProductLock,ProductSourceChanged}=requireLocal('./lib/repos/product-protection.ts');
    const {serveFilePathUrl}=requireLocal('./lib/serve-file-sign.ts');
    const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
    const sharp=requireLocal('sharp');
    const temp=await fs.mkdtemp(path.join(os.tmpdir(),'product-view-'));
    try{
      const {id}=await createProject({userId:u.id,title:'product images'});
      for(const name of ['mark','font','package']){
        const file=path.join(temp,name+'.png');
        await sharp({create:{width:8,height:10,channels:3,background:'#17bb99'}}).png().toFile(file);
        await createAsset({projectId:id,type:'prop',name,mediaUrls:[serveFilePathUrl(file)]});
      }
      const rows=async()=>(await projectRights(id,'commercial')).rows;
      for(const row of await rows())assert.equal(await setRights(id,{...row,source:'Test',scope:'commercial',expires:''}),200);
      const [mark,license,asset]=await rows();
      const kit=await saveBrand(id,{client:'test',brand:'one',product:'large',color:'#998877',font:'example',revision:0,mark,license});
      const operate=data=>protectProduct(id,kit.id,data);
      const {src}=await operate({action:'preview',revision:0,kitRevision:1,asset});
      const spec={action:'approve',revision:0,...src,box:{left:1,top:2,width:4,height:5}};
      const attempts=await Promise.allSettled([operate(spec),operate(spec)]);
      assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
      assert(attempts.find(r=>r.status==='rejected').reason instanceof ProductSourceChanged);
      assert.equal((await operate({...spec,revision:1,action:'render',color:'#111111'})).verified,20);
      const {readViews,operateView}=requireLocal('./lib/repos/product-views.ts');
      const file=path.join(temp,'photo.png');
      await sharp({create:{width:7,height:12,channels:3,background:'#5099aa'}}).png().toFile(file);
      await createAsset({projectId:id,type:'prop',name:'side',data:{productImage:'photo'},mediaUrls:[serveFilePathUrl(file)]});
      const prop=(await rows()).find(r=>r.name==='side');
      assert.equal(await setRights(id,{...prop,source:'Test',scope:'commercial',expires:''}),200);
      await createAsset({projectId:id,type:'storyboard',name:'board',shotNumber:3});
      const read=()=>readViews(id,kit.id,true);
      const edit=(v,owner=true)=>operateView(id,kit.id,v,owner);
      const {photos,boards}=await read();
      assert.equal(photos.length,1);
      const shot={kitId:kit.id,kitRevision:1,angle:'side',revision:0,board:boards[0],asset:photos[0]};
      const proof=await edit({...shot,action:'preview'});
      const approve=()=>edit({...shot,action:'approve',attest:true,digest:proof.digest});
      const results=await Promise.allSettled([approve(),approve()]);
      assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
      assert(results.find(r=>r.status==='rejected').reason instanceof ProductSourceChanged);
      await edit({...shot,action:'assign',revision:1},false);
      assert.equal((await read()).boards[0].angle,'side');
      assert((await edit({...shot,action:'download',revision:2},false)).png.equals(proof.png));
      await edit({...shot,action:'remove',revision:2});
      assert.equal((await read()).boards[0].angle,undefined);
      assert.equal((await readProductLock(id,kit.id)).revision,1);
      const {versions,decideVersion,VersionChanged}=requireLocal('./lib/repos/client-versions.ts');
      const {runFfmpeg}=requireLocal('./lib/ffmpeg-bin.ts');
      const clip=path.join(temp,'proof.mp4');
      await runFfmpeg(['-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=24:duration=1','-c:v','libx264','-threads','2',clip]);
      await createAsset({projectId:id,type:'final_video',name:'base',data:{brandRun:{...kit,run:'sample'}},mediaUrls:[serveFilePathUrl(clip)]});
      for(const r of (await rows()).filter(r=>r.state!=='ok'))assert.equal(await setRights(id,{...r,source:'Test',scope:'commercial',expires:''}),200);
      const current=async()=>(await versions(id,kit.id,true)).report;
      const choose=v=>decideVersion(id,kit.id,true,v);
      const {film}=await current();
      const goal={market:'Japan',language:'ja',channel:'store',aspect:'16:9',limit:5};
      const proposal={kitId:kit.id,revision:0,action:'submit',stamp:film.stamp,target:goal,note:'internal'};
      const both=await Promise.allSettled([choose(proposal),choose(proposal)]);
      assert.equal(both.filter(e=>e.status==='fulfilled').length,1);
      assert(both.find(e=>e.status==='rejected').reason instanceof VersionChanged);
      const line=(await current()).events[0];
      const accept={kitId:kit.id,slot:line.slot,sequence:1,stamp:film.stamp,action:'approve',revision:1,note:'approved'};
      await choose(accept);
      const payload={...accept,action:'export',sequence:2,revision:2};
      assert.deepEqual((await choose(payload)).card.target,goal);
      {
        const {makeChannelPackage}=requireLocal('./lib/repos/channel-package.ts');
        const {unzipSync}=requireLocal('fflate');
        const {note,...args}=payload;
        const delivery=await makeChannelPackage(id,kit.id,{...args,action:'package'});
        const bundle=unzipSync(delivery.zip);
        const receipt=JSON.parse(Buffer.from(bundle['manifest.json']).toString());
        assert.deepEqual(receipt.target,goal);
        assert.equal(receipt.video.durationMs,1000);
        assert.equal(receipt.approvedSha256,film.digest);
        assert.deepEqual([receipt.video.width,receipt.video.height],[320,180]);
        assert.equal(receipt.video.streams[0].packets,24);
        assert.equal((await sharp(bundle[receipt.thumbnail.file]).metadata()).format,'jpeg');
        assert.equal(Object.keys(bundle).length,3);
        console.log('OK channel package measured store edition, MP4 and JPEG');
      }
      await choose({...payload,action:'withdraw',note:'correction'});
      await assert.rejects(choose(payload),VersionChanged);
      {
        const {productionSources,editProduction}=requireLocal('./lib/repos/production-sources.ts');
        const orig=()=>productionSources(id,kit.id,true);
        const info=await orig();
        assert.deepEqual(info.boards,[3]);
        const declared={action:'save',kitId:kit.id,revision:0,stamp:info.stamp,entries:[{shot:3,method:'capture',code:info.sources.find(s=>s.name==='side').code}]};
        const record=v=>editProduction(id,kit.id,true,v);
        const both=await Promise.allSettled([record(declared),record(declared)]);
        assert.equal(both.filter(r=>r.status==='fulfilled').length,1);
        assert(both.find(r=>r.status==='rejected').reason instanceof VersionChanged);
        const change={revision:1,kitId:kit.id,stamp:info.stamp,attest:true,action:'approve'};
        await record(change);
        const auth={...change,revision:2,action:'export'};
        const proofCard=await record(auth);
        assert.equal(proofCard.card.shots[0].sources[0].reference,declared.entries[0].code);
        assert(!JSON.stringify(proofCard).includes('side'));
        await record({...auth,action:'withdraw'});
        await assert.rejects(record(auth),VersionChanged);
      }



      assert(await deleteProjectCascade(id,u.id));
      assert.equal(await readProductLock(id,kit.id),null);
      assert.equal(await db.get('SELECT kit_id FROM project_product_views WHERE project_id=?',[id]),null);
      assert.equal(await db.get('SELECT kit_id FROM project_client_versions WHERE project_id=?',[id]),null);
      assert.equal(await db.get('SELECT kit_id FROM project_production_sources WHERE project_id=?',[id]),null);
      console.log('OK production sources concurrent save, attestation, reference, withdrawal and cascade');
      console.log('OK client versions concurrent submission, export, withdrawal and cascade');
      console.log('OK product views CAS, editor selection, approved PNG, independent slots and removal');
      console.log('OK product protection concurrent approval, PNG and cascade');
    }finally{await fs.rm(temp,{recursive:true,force:true})}
  }
  {
    const {createProject,deleteProjectCascade} = requireLocal('./lib/repos/project-repo.ts');
    const {createAsset} = requireLocal('./lib/repos/asset-repo.ts');
    const {recastPreview,recast} = requireLocal('./lib/repos/recast.ts');
    const copy = await createProject({userId:u.id,title:'test recast'});
    const projectId=copy.id;
    await createAsset({projectId,type:'script',name:'剧本',data:{shots:[1,2].map(n=>({shotNumber:n,shotId:'s'+n,characters:['泉']}))}});
    const actor=await createAsset({projectId,type:'character',name:'舟',mediaUrls:['https://example.invalid/cast.png']});
    for (const shotNumber of [1,2])await createAsset({projectId,type:'video',name:'clip',shotNumber});
    const {revision}=await recastPreview(projectId);
    const save=()=>recast(projectId,{revision,name:'泉',asset:actor.id,ids:['s2']});
    assert.deepEqual((await Promise.all([save(),save()])).sort(),[200,409]);
    const clips=await db.query("SELECT shot_number,stale FROM project_assets WHERE project_id=? AND type='video'",[projectId]);
    assert.deepEqual(clips.filter(x=>x.stale).map(x=>x.shot_number),[2]);
    assert(await deleteProjectCascade(copy.id,u.id));
    console.log('OK recast preview locks revision and invalidates selected video only');
  }
  {
    const {createProject,deleteProjectCascade}=requireLocal('./lib/repos/project-repo.ts');
    const {createAsset}=requireLocal('./lib/repos/asset-repo.ts');
    const {projectRights,setRights}=requireLocal('./lib/repos/asset-rights.ts');
    const {shotOrigins,setShotOrigin,OriginConflict}=requireLocal('./lib/repos/shot-origins.ts');
    const {readLocations,saveLocation,locationImage,LocationConflict}=requireLocal('./lib/repos/location-cards.ts');
    const {serveFilePathUrl}=requireLocal('./lib/serve-file-sign.ts');
    const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
    const sharp=requireLocal('sharp');
    const temp=await fs.mkdtemp(path.join(os.tmpdir(),'locations-'));
    try {
      const {id}=await createProject({userId:u.id,title:'Location catalog'});
      const file=path.join(temp,'bridge.png');
      await sharp({create:{width:32,height:16,channels:3,background:'#209080'}}).png().toFile(file);
      await createAsset({projectId:id,type:'scene',name:'bridge',mediaUrls:[serveFilePathUrl(file)]});
      const [r]=(await projectRights(id,'public')).rows;
      assert.equal(await setRights(id,{...r,source:'Local collection',scope:'public',expires:''}),200);
      const [photo]=(await readLocations(id,true)).photos;
      const v={name:'Stone Bridge',area:'East',aliases:['Arch'],date:'2024-06-12',season:'夏',pronunciation:'Stone Bridge',photo,revision:0};
      await assert.rejects(saveLocation(id,'stranger',v),LocationConflict);
      const saved=await saveLocation(id,u.id,v);
      await saveLocation(id,u.id,{...v,area:'West'});
      assert.equal((await readLocations(id,false)).cards.length,2);
      assert.equal((await sharp(await locationImage(id,saved.id,1)).metadata()).format,'webp');
      const concurrent=await Promise.allSettled(['Spring','Summer'].map(word=>saveLocation(id,u.id,{...v,...saved,aliases:[word]})));
      assert.equal(concurrent.filter(x=>x.status==='fulfilled').length,1);
      assert(concurrent.some(x=>x.status==='rejected' && x.reason instanceof LocationConflict));
      await assert.rejects(locationImage(id,saved.id,1),LocationConflict);
      const {landmarkMenu,landmarkPair,saveLandmark}=requireLocal('./lib/repos/landmark-review.ts');
      await createAsset({projectId:id,type:'storyboard',name:'new view',shotNumber:1,mediaUrls:[serveFilePathUrl(file)]});
      const boardGrant=(await projectRights(id,'internal')).rows.find(x=>x.kind==='storyboard');
      assert.equal(await setRights(id,{...boardGrant,source:'Internal preview',scope:'internal',expires:''}),200);
      const menu=await landmarkMenu(id,true);
      const pair=await landmarkPair(id,{...menu.places[0],...menu.boards[0]});
      const review={...pair.anchor,reference:{x:8,y:30,w:10,h:10},render:{x:32,y:15,w:10,h:10},comment:'Arch moved'};
      assert.ok((await saveLandmark(id,u.id,review)).id);
      const [stored]=(await landmarkMenu(id,false)).notes;
      assert.deepEqual(stored.render,review.render);
      await assert.rejects(saveLandmark(id,u.id,{...review,binding:'0'.repeat(64)}),LocationConflict);
      const {readItinerary,saveItinerary,ItineraryConflict}=requireLocal('./lib/repos/itinerary.ts');
      const trip=await readItinerary(id,true);
      const route={...trip,stops:trip.places.map((p,i)=>({...p,id:'visit-'+i})),assignments:[{board:trip.boards[0].board,stop:'visit-1'}]};
      const edits=await Promise.allSettled([1,2].map(()=>saveItinerary(id,u.id,route)));
      assert.equal(edits.filter(x=>x.status==='fulfilled').length,1);
      assert(edits.some(x=>x.status==='rejected' && x.reason instanceof ItineraryConflict));
      const revised=await readItinerary(id,false);
      assert.equal(revised.stops.length,2);
      assert.equal(revised.assignments[0].stop,'visit-1');
      assert.equal(revised.revision,1);
      const {historicalIndex,updateCitation,CitationChanged}=requireLocal('./lib/repos/historical-sources.ts');
      await createAsset({projectId:id,type:'script',name:'剧本',data:{shots:[{shotNumber:1,narration:'Stone arches'}]}});
      const references=await historicalIndex(id,u.id,true);
      const book={location:references.places[0].location,placeRevision:references.places[0].revision,era:'清代',source:'桥梁图志',locator:'卷二',target:references.targets[0].binding,verified:false,revision:0};
      const citation=await updateCitation(id,u.id,book);
      const decisions=await Promise.allSettled([1,2].map(()=>updateCitation(id,u.id,{...citation,verified:true})));
      assert.equal(decisions.filter(x=>x.status==='fulfilled').length,1);
      assert(decisions.some(x=>x.status==='rejected' && x.reason instanceof CitationChanged));
      assert((await historicalIndex(id,u.id,true)).citations[0].verified);
      const {filmingPermits,setPermit,PermitChanged}=requireLocal('./lib/repos/filming-permits.ts');
      const records=await filmingPermits(id,'public',true);
      const scenePermit=records.rows.find(r=>r.kind==='scene');
      const requestPermit={...scenePermit,status:'allowed',expires:records.today,record:'Archive A'};
      const grants=await Promise.allSettled([1,2].map(()=>setPermit(id,u.id,requestPermit)));
      assert.equal(grants.filter(x=>x.status==='fulfilled').length,1);
      assert(grants.some(x=>x.status==='rejected' && x.reason instanceof PermitChanged));
      const sceneResult=(await filmingPermits(id,'commercial',false)).rows.find(r=>r.kind==='scene');
      assert.equal(sceneResult.permit,'allowed');
      assert.equal(sceneResult.state,'limited');
      assert.equal(sceneResult.record,undefined);
      const {documentaryBoard,decideReview,ReviewConflict}=requireLocal('./lib/repos/documentary-review.ts');
      const committee=await documentaryBoard(id,u.id);
      const claim=committee.rows.find(x=>x.type==='fact');
      assert.ok(claim.ready);
      const assign={...claim,action:'assign',seat:committee.people[0].seat};
      const race=await Promise.allSettled([1,2].map(()=>decideReview(id,u.id,assign)));
      assert.equal(race.filter(x=>x.status==='fulfilled').length,1);
      assert(race.some(x=>x.status==='rejected'&&x.reason instanceof ReviewConflict));
      await decideReview(id,u.id,{...assign,revision:1,action:'return',note:'Review the year'});
      const reviewed=await documentaryBoard(id,u.id);
      assert.equal(reviewed.returns.length,1);
      assert.equal(reviewed.rows.find(x=>x.type==='fact').state,'return');
      const {documentaryArchive,archiveHtml}=requireLocal('./lib/repos/documentary-archive.ts');
      const bundle=await documentaryArchive(id,u.id);
      const printed=archiveHtml(bundle.report);
      assert(printed.includes('退回记录 r2'));
      assert(!printed.includes('Review the year')&&!printed.includes(id)&&!printed.includes(u.id));
      assert(bundle.report.attention>0);
      console.log('OK time-coded public documentary archive with redacted reviews');
      const {rememberPosition,recentPositions}=requireLocal('./lib/repos/work-positions.ts');
      assert.equal(await rememberPosition(u.id,id,1),true);
      assert.equal(await rememberPosition(u.id,id,2),false);
      const visits=await recentPositions(u.id);
      assert.equal(visits.find(v=>v.id===id).shot,1);
      assert(!JSON.stringify(visits).includes('Stone arches'));







      const {searchWorkbench}=requireLocal('./lib/repos/workbench-find.ts');
      const found=await searchWorkbench(u.id,'Stone arches',0);
      assert(found.items.some(item=>item.href==='/projects/'+id+'#series-shot-1'));
      assert(!JSON.stringify(found).includes('Stone arches'));
      console.log('OK workbench find on a primary script without leaking dialogue');
      assert(await deleteProjectCascade(id,u.id));
      assert.equal((await readLocations(id,false)).cards.length,0);
      console.log('OK location namesakes, project scope, conflicting edits, source and cascade');
      assert.equal((await landmarkMenu(id,false)).notes.length,0);
      console.log('OK landmark review pinned to two images and normalized regions');
      assert.equal((await readItinerary(id,false)).revision,0);
      console.log('OK trip plan visit order, concurrent writes and cascade');
      assert.equal((await requireLocal('./lib/db-driver.ts').getDbDriver().query('SELECT * FROM project_citations WHERE project_id=?',[id])).length,0);
      console.log('OK historical references, review revision and cascade');
      assert.equal((await requireLocal('./lib/db-driver.ts').getDbDriver().query('SELECT ref FROM project_filming_permits WHERE project_id=?',[id])).length,0);
      console.log('OK filming scope, deadline, private record, concurrent writes and cascade');
      assert.equal((await requireLocal('./lib/db-driver.ts').getDbDriver().query('SELECT target FROM project_documentary_reviews WHERE project_id=?',[id])).length,0);
      assert(!(await recentPositions(u.id)).some(v=>v.id===id));
      assert.equal((await requireLocal('./lib/db-driver.ts').getDbDriver().query('SELECT shot FROM project_work_positions WHERE project_id=?',[id])).length,0);
      console.log('OK personal work positions and cascade');
      console.log('OK documentary review, isolated decisions, conflicts and cascade');
      const film=await createProject({userId:u.id,title:'Provenance'});
      for(const i of [2,5])await createAsset({projectId:film.id,type:'storyboard',shotNumber:i,name:'cut',mediaUrls:[serveFilePathUrl(file)]});
      const inspect=()=>shotOrigins(film.id,u.id,true);
      const [first]=(await inspect()).entries;
      const labels=await Promise.allSettled(['live','restored'].map(origin=>setShotOrigin(film.id,u.id,{...first,origin})));
      assert.equal(labels.filter(x=>x.status==='fulfilled').length,1);
      assert(labels.some(x=>x.status==='rejected' && x.reason instanceof OriginConflict));
      const marked=(await inspect()).entries;
      assert.equal(marked.length,2);
      assert(marked.every(x=>x.origin===marked[0].origin && x.revision===1));
      await setShotOrigin(film.id,u.id,{...marked[0],origin:'imagined'});
      assert.equal((await inspect()).entries[1].origin,'imagined');
      const {climateHistory,reviewClimate,CutChanged}=requireLocal('./lib/repos/climate-review.ts');
      const framePair=await climateHistory(film.id,true);
      framePair.boards[0].values.season='冬';
      framePair.boards[1].values.season='夏';
      const note={left:framePair.boards[0],right:framePair.boards[1],revision:0,decision:'intent',remark:'Seasonal montage'};
      const climateEdits=await Promise.allSettled([1,2].map(()=>reviewClimate(film.id,u.id,note)));
      assert.equal(climateEdits.filter(x=>x.status==='fulfilled').length,1);
      assert(climateEdits.some(x=>x.status==='rejected'&&x.reason instanceof CutChanged));
      await reviewClimate(film.id,u.id,{...note,revision:1,decision:'fix',remark:'Hold for edit'});
      const notes=(await climateHistory(film.id,false)).history;
      assert.deepEqual(notes.map(x=>x.decision),['fix','intent']);

      assert(await deleteProjectCascade(film.id,u.id));
      assert.equal((await requireLocal('./lib/db-driver.ts').getDbDriver().query('SELECT digest FROM project_shot_origins WHERE project_id=?',[film.id])).length,0);
      console.log('OK shot origin digest reuse, concurrency, revision and cascade');
      assert.equal((await climateHistory(film.id,false)).revision,0);
      console.log('OK climate transitions, creative intent and revision history');
    } finally { await fs.rm(temp,{recursive:true,force:true}); }
  }
  {
    const {createProject,deleteProjectCascade}=requireLocal('./lib/repos/project-repo.ts');
    const {createAsset}=requireLocal('./lib/repos/asset-repo.ts');
    const {projectRights,setRights}=requireLocal('./lib/repos/asset-rights.ts');
    const {cardOptions,publicCharacterCard,StaleCard}=requireLocal('./lib/repos/character-card.ts');
    const p=await createProject({userId:u.id,title:'card test'});
    await createAsset({projectId:p.id,type:'character',name:'主角',mediaUrls:['https://example.invalid/not-local.png']});
    const args={index:0,label:'角色',views:{front:0},colors:{},revision:(await cardOptions(p.id)).revision};
    const [asset]=(await projectRights(p.id,'public')).rows;
    assert.equal(await setRights(p.id,{...asset,scope:'public',source:'Test',expires:''}),200);
    await assert.rejects(publicCharacterCard(p.id,args),StaleCard);
    const result=await publicCharacterCard(p.id,{...args,revision:(await cardOptions(p.id)).revision});
    assert.equal(result.images,0);
    assert.equal(result.missing,7);
    assert(!Buffer.from(result.bytes).includes('example.invalid'));
    assert(await deleteProjectCascade(p.id,u.id));
    console.log('OK character card rejects old rights snapshot and excludes remote images');
  }
  {
    const {createStageModel,updateStageModel,getStageModel,deleteStageModel}=requireLocal('./lib/repos/stage-model-repo.ts');
    const {model}=await createStageModel({userId:u.id,name:'长凳',modelGroup:'河岸',grade:'rough',category:'prop',
      fileKey:'f'.repeat(32),promptEn:'bench',tags:[],sizeBytes:100,triangles:20,textures:0,thumbnail:'',
      size:{w:1.2,h:0.5,d:0.3},yawOffsetDeg:0,solid:true});
    assert.equal(model.modelGroup,'河岸');
    assert.equal(await updateStageModel(model.id,'not-the-owner',{modelGroup:'wrong'}),null);
    assert.equal((await getStageModel(model.id,u.id)).modelGroup,'河岸');
    assert.equal((await updateStageModel(model.id,u.id,{modelGroup:''})).modelGroup,undefined);
    {
      const {createProject,deleteProjectCascade}=requireLocal('./lib/repos/project-repo.ts');
      const {placeModel}=requireLocal('./lib/stage-models.ts');
      const stage=requireLocal('./app/api/projects/[id]/stage/route.ts');
      const sample=await createProject({userId:u.id,title:'placement'});
      const context={params:Promise.resolve({id:sample.id})};
      {
        const {createAsset,getLatestStoryboard}=requireLocal('./lib/repos/asset-repo.ts');
        const pick=requireLocal('./app/api/projects/[id]/candidates/pick/route.ts');
        const shotNumber=5;
        const {traceReferences}=requireLocal('./lib/reference-trace-server.ts');
        const referenceTrace=traceReferences(sample.id,['test-ref'],[['scene','test-ref']]);
        const addBatch=label=>createAsset({projectId:sample.id,type:'candidate_set',shotNumber,name:label,
          data:{referenceTrace,candidates:[{id:'tile',variantLabel:label,imageUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}]}});
        const batch=await addBatch('left');
        await addBatch('right');
        const before=await createAsset({projectId:sample.id,type:'storyboard',shotNumber,name:'old',mediaUrls:['before']});
        const apply=payload=>pick.POST(req('POST',{shotNumber,...payload}),context);
        const chosen=await (await apply({pickedId:'tile',setId:batch.id})).json();
        assert.equal(chosen.ok,true);
        const live=await getLatestStoryboard(sample.id,shotNumber);
        assert.equal(live.id,chosen.receipt);
        assert.equal(JSON.parse(live.data).variantLabel,'left');
        assert.deepEqual(JSON.parse(live.data).referenceTrace,referenceTrace);
        console.log('OK reference trace survives a candidate choice');
        assert.equal((await apply({shotNumber:6,undoReceipt:chosen.receipt})).status,409);
        const restored=await (await apply({undoReceipt:chosen.receipt})).json();
        assert.equal(restored.imageUrl,'before');
        assert.equal((await getLatestStoryboard(sample.id,shotNumber)).id,before.id);
        assert.equal((await apply({undoReceipt:chosen.receipt})).status,409);
        const stale=await createAsset({projectId:sample.id,type:'candidate_set',shotNumber,name:'stale',
          data:{storyboardBaseline:null,candidates:[{id:'tile',imageUrl:'unused'}]}});
        assert.equal((await apply({pickedId:'tile',setId:stale.id})).status,409);
        assert.equal((await getLatestStoryboard(sample.id,shotNumber)).id,before.id);
        console.log('OK candidate exact set, stale selection, scoped undo and replay rejection');
        const review=requireLocal('./app/api/projects/[id]/candidates/review/route.ts');
        const pair=await createAsset({projectId:sample.id,type:'candidate_set',shotNumber,name:'compare',
          data:{candidates:['red','blue'].map(id=>({...JSON.parse(batch.data).candidates[0],id,variantLabel:id}))}});
        const readChoice=async()=> (await review.GET(new Request('http://localhost/review?shot=5&setId='+pair.id,{headers:req().headers}),context)).json();
        const initial=await readChoice();
        assert.ok(initial.owner && initial.revision);
        const recommend=await Promise.all(['red','blue'].map(pickedId=>review.PATCH(req('PATCH',{
          shot:5,pickedId,setId:pair.id,revision:initial.revision}),context)));
        assert.deepEqual(recommend.map(r=>r.status).sort(),[200,409]);
        const fresh=await readChoice();
        assert.notEqual(fresh.revision,initial.revision);
        const race=await Promise.all(['red','blue'].map(pickedId=>apply({pickedId,setId:pair.id,revision:fresh.revision})));
        assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
        const winner=await race.find(r=>r.ok).json();
        assert.equal((await getLatestStoryboard(sample.id,shotNumber)).id,winner.receipt);
        assert.equal((await apply({undoReceipt:winner.receipt})).status,200);
        assert.equal((await getLatestStoryboard(sample.id,shotNumber)).id,before.id);
        console.log('OK concurrent candidate recommendations and picks, one winner and safe undo');
      }
      const mark=async intentionalCrossing=>await (await stage.POST(req('POST',{
        shotNumber:1,camera:{x:0,z:0,yawDeg:0},actors:[],intentionalCrossing
      }),context)).json();
      const note=async()=> (await (await stage.GET(new Request('http://localhost/stage?shot=1',{headers:req().headers}),context)).json()).scene.intentionalCrossing;
      assert.equal((await mark(true)).saved,true);
      assert.equal(await note(),true);
      assert.equal((await mark(false)).changed,false);
      assert.equal(await note(),undefined);
      console.log('OK intentional crossing annotation round trip');
      const {cameraAt,parseCameraPath}=requireLocal('./lib/stage-motion.ts');
      const markPath=async cameraPath=>await (await stage.POST(req('POST',{
        shotNumber:1,camera:{x:0,z:0,yawDeg:0},actors:[],cameraPath
      }),context)).json();
      const pathRead=async()=> (await (await stage.GET(new Request('http://localhost/stage?shot=1',{headers:req().headers}),context)).json()).scene.cameraPath;
      const rawPath={start:{x:0,z:0,yawDeg:178},hold:{x:1,z:1,yawDeg:-178},end:{x:2,z:1,yawDeg:-140},durationMs:6000,pauseMs:1000,easing:'smooth'};
      assert.equal((await markPath(rawPath)).saved,true);
      assert.deepEqual(await pathRead(),parseCameraPath(rawPath));
      assert.equal(Math.abs(cameraAt(await pathRead(),1250).yawDeg),180);
      assert.equal((await markPath(undefined)).changed,false);
      assert.equal(await pathRead(),undefined);
      console.log('OK director stage camera curve and deletion');
      const rig={version:1,key:2,fill:0,ambient:0.3};
      const writeRig=async (lightRig,x)=>stage.POST(req('POST',{
        shotNumber:1,camera:{x,z:0,yawDeg:0},actors:[],lightRig
      }),context);
      const readRig=async()=> (await (await stage.GET(new Request('http://localhost/stage?shot=1',{headers:req().headers}),context)).json()).scene;
      assert.equal((await writeRig(rig,0)).status,200);
      assert.deepEqual((await readRig()).lightRig,rig);
      assert.equal((await writeRig((await readRig()).lightRig,3)).status,200);
      assert.equal((await writeRig({...rig,key:-1},1)).status,400);
      assert.equal((await readRig()).camera.x,3);
      assert.deepEqual((await readRig()).lightRig,rig);
      assert.equal((await writeRig(undefined,3)).status,200);
      assert.equal((await readRig()).lightRig,undefined);
      console.log('OK per-shot lighting survives camera edits and invalid writes');
      const left=placeModel(model,[]),right=placeModel(model,[left]);
      const save=async hiddenNodes=>await (await stage.POST(req('POST',{
        shotNumber:2,camera:{x:0,z:0,yawDeg:0},actors:[{id:'a0',name:'A',x:0,z:5}],
        props:[{...left,hiddenNodes},right],
      }),context)).json();
      const readScene=async()=> (await (await stage.GET(new Request('http://localhost/stage?shot=2',{headers:req().headers}),context)).json()).scene;
      assert.equal((await save([2,1])).saved,true);
      const reload=await readScene();
      assert.deepEqual(reload.props[0].hiddenNodes,[2,1]);
      assert.equal(reload.props[1].hiddenNodes,undefined);
      const {modelReferenceAudit}=requireLocal('./lib/repos/stage-model-repo.ts');
      assert.deepEqual(await modelReferenceAudit(u.id,model.id,model.url),{shots:1,stale:0,unreadable:0});
      assert.equal((await modelReferenceAudit(u.id,model.id,'different')).stale,1);
      assert.equal((await modelReferenceAudit(randomUUID(),model.id,model.url)).shots,0);
      console.log('OK archive references count distinct shots, detect stale URL and isolate owners');
      assert.equal((await save([1,2])).changed,false);
      assert.equal((await save([])).changed,true);
      const {reconnectModel}=requireLocal('./lib/model-recovery.ts');
      const {STAGE_SCENE_TYPE}=requireLocal('./lib/stage-blocking.ts');
      const stored=await db.get('SELECT data FROM project_assets WHERE project_id=? AND type=? AND shot_number=2',[sample.id,STAGE_SCENE_TYPE]);
      const stale=JSON.parse(stored.data);
      stale.props[0].url='/api/serve-file?key='+'a'.repeat(32);
      await db.run('UPDATE project_assets SET data=? WHERE project_id=? AND type=? AND shot_number=2',[JSON.stringify(stale),sample.id,STAGE_SCENE_TYPE]);
      await assert.rejects(reconnectModel(randomUUID(),model,model.thumbnail,true));
      // The group was cleared after the original model was created.
      await assert.rejects(reconnectModel(u.id,model,'superseded',true), /模型已变化/);
      const currentModel=await getStageModel(model.id,u.id);
      assert.equal(currentModel.thumbnail,model.thumbnail);
      assert.equal(await reconnectModel(u.id,currentModel,currentModel.thumbnail,false),0);
      assert.equal((await readScene()).props[0].url,stale.props[0].url);
      assert.equal(await reconnectModel(u.id,currentModel,currentModel.thumbnail,true),1);
      assert.equal((await readScene()).props[0].url,model.url);
      assert.equal(await reconnectModel(u.id,currentModel,currentModel.thumbnail,true),0);
      assert.equal(await note(),undefined);
      assert.equal((await db.get('SELECT count(*) AS n FROM project_assets WHERE project_id=? AND type=? AND shot_number=1',[sample.id,STAGE_SCENE_TYPE])).n.toString(),'1');
      console.log('OK owner-only opt-in shot link recovery and repeat');
      assert.equal((await readScene()).props[0].hiddenNodes,undefined);
      assert(await deleteProjectCascade(sample.id,u.id));
      console.log('OK node visibility persists per placement, restores and invalidates cached views');
    }
    assert(await deleteStageModel(model.id,u.id));
    console.log('OK grouped stage model survives reload, owner check and ungroup');
  }
  {
    const {createProject,deleteProjectCascade} = requireLocal('./lib/repos/project-repo.ts');
    const {createAsset,listAssetsByType} = requireLocal('./lib/repos/asset-repo.ts');
    const {reviewedScript} = requireLocal('./lib/script-intent-server.ts');
    const timeline = requireLocal('./app/api/projects/[id]/timeline/route.ts');
    const copy = await createProject({userId:u.id,title:'source pages'});
    const context = {params:Promise.resolve({id:copy.id})};
    const result = reviewedScript(['小雨：请进。','[[分页]]','[[分页]]','小雨：请进。'].join('\n'),'split',4);
    assert.ok(result.ok);
    await createAsset({projectId:copy.id,type:'script',name:'剧本',data:result.script});
    const {revision} = await (await timeline.GET(req(), context)).json();
    const saved = await timeline.POST(req('POST',{revision,shotOrder:[2,1]}),context);
    assert.equal(saved.status,200);
    const [asset] = await listAssetsByType(copy.id,'script');
    const stored = JSON.parse(asset.data).shots.map(s=>s.scriptSource.document.page);
    assert.deepEqual(stored,[3,1]);
    assert(await deleteProjectCascade(copy.id,u.id));
    console.log('OK source locations survive reordering identical dialogue');
  }
  {
    const {createProject,deleteProjectCascade}=requireLocal('./lib/repos/project-repo.ts');
    const {createAsset,getAsset}=requireLocal('./lib/repos/asset-repo.ts');
    const {POST}=requireLocal('./app/api/projects/[id]/copy-shot/route.ts');
    const {scriptAssetRevision}=requireLocal('./lib/polish-revision.ts');
    const p=await createProject({userId:u.id,title:'copy selection'});
    const data={shots:[{shotNumber:2,lightingIntent:'warm',dialogue:'old'},{shotNumber:3,dialogue:'keep'}]};
    const asset=await createAsset({projectId:p.id,type:'script',name:'剧本',data});
    const submit=(mode,receipt)=>POST(req('POST',{mode,receipt,assetId:asset.id,revision:scriptAssetRevision(JSON.stringify(data)),from:0,to:1,groups:['style'],purpose:'internal'}),{params:Promise.resolve({id:p.id})});
    const {receipt,edits}=await (await submit('preview')).json();
    assert.equal(edits.length,1);
    const results=await Promise.all([submit('apply',receipt),submit('apply',receipt)]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    assert.deepEqual(JSON.parse((await getAsset(asset.id)).data).shots[1],{...data.shots[1],lightingIntent:'warm'});
    assert(await deleteProjectCascade(p.id,u.id));
    console.log('OK shot copy rechecks the preview and applies one concurrent save');
  }
  {
    const {createProject,deleteProjectCascade}=requireLocal('./lib/repos/project-repo.ts');
    const {createAsset,getAsset}=requireLocal('./lib/repos/asset-repo.ts');
    const {PATCH}=requireLocal('./app/api/projects/[id]/board-notes/route.ts');
    const {describeBoard}=requireLocal('./lib/repos/board-notes.ts');
    const p=await createProject({userId:u.id,title:'proof'});
    const board=await createAsset({projectId:p.id,type:'storyboard',name:'board',shotNumber:6,mediaUrls:['https://example.invalid/frame'],data:{prompt:'test'}});
    const read=async()=>{const row=await getAsset(board.id);return describeBoard(row,JSON.parse(row.data));};
    const proof={returned:true,lines:[{kind:'sign',expected:'东站',observed:'冬站'}]};
    const payload={number:6,id:board.id,revision:(await read()).revision,proof};
    const patch=()=>PATCH(req('PATCH',payload),{params:Promise.resolve({id:p.id})});
    const responses=await Promise.all([patch(),patch()]);
    assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
    assert.deepEqual((await read()).proof,proof);
    const focus=[{kind:'change',x:0.6,y:0.5,w:0.4,h:0.3}];
    const mark={id:board.id,number:6,focus,revision:(await read()).revision};
    const focusPatch=()=>PATCH(req('PATCH',mark),{params:Promise.resolve({id:p.id})});
    assert.equal((await focusPatch()).status,200);
    assert.equal((await focusPatch()).status,409);
    const marked=await read();
    assert.deepEqual(marked.proof,proof);
    assert.deepEqual(marked.focus,focus);
    console.log('OK focus region survives alongside the text proof');
    const sheets=requireLocal('./app/api/projects/[id]/review-sheets/route.ts');
    const response=await sheets.GET(req(),{params:Promise.resolve({id:p.id})});
    assert.equal(response.status,200);
    const html=await response.text();
    assert.match(html,/第 6 镜/);
    assert.doesNotMatch(html,/example.invalid|冬站|<img/);
    console.log('OK review sheet hides private URLs and review annotations');
    const {decideBoard,readBoardChecks}=requireLocal('./lib/repos/board-lock.ts');
    const {listProjectAssets}=requireLocal('./lib/repos/asset-repo.ts');
    const v=await createAsset({projectId:p.id,type:'video',name:'v',shotNumber:6,mediaUrls:['https://example.invalid/a.mp4']});
    const reread=async()=>(await readBoardChecks(p.id,await listProjectAssets(p.id)))[0];
    const open=await reread();
    const lock=()=>decideBoard(p.id,{...open,action:'lock'});
    const decisions=await Promise.all([lock(),lock()]);
    assert.equal(decisions.filter(Boolean).length,1);
    const locked=await reread();
    assert.equal(locked.state,'locked');
    const approved=await decideBoard(p.id,{...locked,action:'approve',video:v.id});
    assert(approved.videos[0].reviewed);
    assert.equal((await decideBoard(p.id,{...approved,action:'unlock'})).videos[0].reviewed,false);
    console.log('OK board lock rejects concurrent saves and resets only its own approvals');
    assert(await deleteProjectCascade(p.id,u.id));
    assert.equal(await db.get('SELECT * FROM project_board_locks WHERE project_id=?',[p.id]),null);
    console.log('OK per-board text return persists and blocks a stale revision');
  }
  {
    const {createProject,deleteProjectCascade} = requireLocal('./lib/repos/project-repo.ts');
    const {createAsset} = requireLocal('./lib/repos/asset-repo.ts');
    const {PATCH} = requireLocal('./app/api/projects/[id]/route.ts');
    const p = await createProject({userId:u.id,title:'polish edition'});
    const context = {params:Promise.resolve({id:p.id})};
    const shots = [{shotNumber:1,dialogue:'original'}];
    const asset = await createAsset({projectId:p.id,type:'script',name:'剧本',data:{shots}});
    const read = async () => {
      const get=req();
      get.nextUrl=new URL('http://localhost/api/assets?type=script&projectId='+p.id);
      return (await (await library.GET(get)).json())[0];
    };
    const base=await read();
    const payload = {assetId:asset.id,polishRevision:base.scriptRevision,polishEntry:{polished:'one\nB\nthree'}};
    assert.equal((await PATCH(req('PATCH',payload),context)).status,200);
    assert.equal((await PATCH(req('PATCH',payload),context)).status,409);
    const result=await read();
    assert.deepEqual(result.data.shots,shots);
    assert.deepEqual(result.data.polishHistory,[payload.polishEntry]);
    assert.notEqual(result.scriptRevision,base.scriptRevision);
    const notes=requireLocal('./app/api/projects/[id]/script-notes/route.ts');
    const noteRequest=(method,body)=>new Request('http://localhost/script-notes?assetId='+asset.id, {
      method,headers:req().headers,body:JSON.stringify(body)
    });
    const noteList=async()=> (await (await notes.GET(noteRequest('GET'),context)).json()).notes;
    assert.equal((await notes.POST(noteRequest('POST',{line:2,text:'verify',scriptRevision:result.scriptRevision}),context)).status,200);
    const [point]=await noteList();
    assert.equal(point.line,2);
    assert.equal((await notes.PATCH(noteRequest('PATCH',{id:point.id,version:1,done:true}),context)).status,200);
    assert.equal((await noteList())[0].done,true);
    assert.equal((await PATCH(req('PATCH',{...payload,polishRevision:result.scriptRevision,polishEntry:{polished:'one'}}),context)).status,200);
    assert.equal((await noteList())[0].line,null);
    assert.equal((await notes.DELETE(noteRequest('DELETE',{id:point.id,version:2}),context)).status,200);
    assert.equal((await noteList()).length,0);
    const beforeAction=await read();
    const shotEdit={revision:beforeAction.scriptRevision,index:0,changes:{action:'Turn around'}};
    const saveAction=(edit)=>PATCH(req('PATCH',{assetId:asset.id,shotEdit:edit}),context);
    assert.equal((await saveAction({...shotEdit,changes:{characters:[]}})).status,400);
    assert.equal((await saveAction(shotEdit)).status,200);
    assert.equal((await saveAction(shotEdit)).status,409);
    assert.deepEqual((await read()).data,{...beforeAction.data,shots:[{...shots[0],action:'Turn around'}]});
    console.log('OK action-only edits preserve cast and reject stale revisions');
    console.log('OK script review notes expire on revision and retain resolution status');
    assert(await deleteProjectCascade(p.id,u.id));
    console.log('OK polish history preserves shots and rejects stale saves');
  }
  {
    const {deleteProjectCascade}=requireLocal('./lib/repos/project-repo.ts');
    const series=requireLocal('./app/api/series/route.ts');
    const cards=requireLocal('./app/api/series/[id]/facts/route.ts');
    const body={seriesTitle:'Timeline',episodes:[1,2,3].map(n=>({premise:'episode '+n}))};
    const {seriesId}=await (await series.POST(req('POST',body))).json();
    assert(seriesId);
    const ctx={params:Promise.resolve({id:seriesId})};
    const set=(revision,from,value)=>cards.PATCH(req('PATCH',{revision,action:'set',fact:{kind:'人物关系',key:'lead',value,from,to:3}}),ctx);
    assert.equal((await set(0,1,'A')).status,200);
    assert.equal((await set(0,2,'stale')).status,409);
    assert.equal((await set(1,2,'B')).status,200);
    const result=await (await cards.GET(req(),ctx)).json();
    assert.deepEqual(result.facts.map(f=>[f.from,f.to,f.value]),[[1,1,'A'],[2,3,'B']]);
    const recaps=requireLocal('./app/api/series/[id]/recap/route.ts');
    const current=await (await recaps.GET(req(),ctx)).json();
    assert.equal(current.number,2);
    assert.deepEqual(current.excerpts.map(e=>e.number),[1]);
    const approve=()=>recaps.PATCH(req('PATCH',{project:current.project,revision:current.revision,chosen:[current.excerpts[0].key]}),ctx);
    assert.equal((await approve()).status,200);
    assert.equal((await approve()).status,409);
    const approved=await (await recaps.GET(req(),ctx)).json();
    assert.deepEqual(approved.chosen,[current.excerpts[0].key]);
    assert.equal((await recaps.PATCH(req('PATCH',{project:approved.project,revision:approved.revision,chosen:null}),ctx)).status,200);
    console.log('OK earlier recap selection, conflict and reset');
    const outfits=requireLocal('./app/api/series/[id]/looks/route.ts');
    const {loadStoryLooks}=requireLocal('./lib/repos/series-look-repo.ts');
    const {createAsset}=requireLocal('./lib/repos/asset-repo.ts');
    const [one,two]=await requireLocal('./lib/repos/series-repo.ts').listSeriesEpisodes(seriesId,u.id);
    const picture=await createAsset({projectId:one.id,type:'character',name:'Autumn',mediaUrls:['https://example.invalid/first.png']});
    await createAsset({projectId:two.id,type:'script',name:'Script',data:{shots:[{shotNumber:1,shotId:'flashback',characters:['Autumn']}]}});
    const look=(revision,change)=>outfits.PATCH(req('PATCH',{revision,project:two.id,...change}),ctx);
    const assignment={action:'look',day:1,asset:picture.id,character:'Autumn',note:'white'};
    assert.equal((await look(0,assignment)).status,200);
    assert.equal((await look(0,assignment)).status,409);
    assert.equal((await look(1,{action:'time',shot:'flashback',day:2})).status,200);
    const pick=await loadStoryLooks(two.id);
    assert.equal(pick(1,['Autumn']).get('Autumn').imageUrl,'https://example.invalid/first.png');
    assert.equal(pick(1,['Other']),undefined);
    assert.equal(pick(2,['Autumn']),undefined);
    const coat = { action:'wear', character:'Autumn', note:'coat', asset:picture.id, version:picture.version,
      start:'flashback', end:'flashback', shots:['flashback'] };
    assert.equal((await look(2,coat)).status,200);
    assert.equal((await loadStoryLooks(two.id))(1,['Autumn']).get('Autumn').note,'coat');
    assert.equal((await look(3,{action:'unwear',character:'Autumn',first:'flashback'})).status,200);
    assert.equal((await loadStoryLooks(two.id))(1,['Autumn']).get('Autumn').note,'white');
    console.log('OK scene costume override and inheritance');
    const audit=requireLocal('./app/api/series/[id]/continuity/route.ts');
    const {checkEpisodeOrder}=requireLocal('./lib/series-continuity.ts');
    const {rows}=await (await audit.GET(req(),ctx)).json();
    assert.equal(rows.length,3);
    assert.equal(rows[1].shots[0].number,1);
    assert.deepEqual(checkEpisodeOrder(rows).filter(x=>x.project===two.id),[]);
    assert.deepEqual(checkEpisodeOrder(rows.slice(1)).filter(x=>x.project===two.id).map(x=>x.category),['人物','造型']);
    assert.equal(JSON.stringify(rows).includes('example.invalid'),false);
    console.log('OK read-only episode references, missing prior and shot number');
    const {claimSeriesSelection,readPilot,decidePilot}=requireLocal('./lib/repos/series-pilot.ts');
    const eps=await requireLocal('./lib/repos/series-repo.ts').listSeriesEpisodes(seriesId,u.id);
    await claimSeriesSelection(seriesId,u.id,eps,[one],{attempt:'try1',previous:null});
    await assert.rejects(()=>claimSeriesSelection(seriesId,u.id,eps,[two],null));
    await db.run("UPDATE projects SET status='draft' WHERE id=?",[one.id]);
    await createAsset({projectId:one.id,type:'pilot_video',name:'Preview',data:{pilotAttempt:'try1'},mediaUrls:['/api/serve-file?key=preview']});
    const pilot=await readPilot(seriesId,u.id,eps);
    assert.equal(pilot.phase,'review');
    assert.equal(await decidePilot(seriesId,u.id,'try1',pilot.cut,false),200);
    assert.equal(await decidePilot(seriesId,u.id,'try1',pilot.cut,true),409);
    await assert.rejects(()=>claimSeriesSelection(seriesId,u.id,eps,[two],null));
    await claimSeriesSelection(seriesId,u.id,eps,[one],{attempt:'try2',previous:'try1'});
    await db.run("UPDATE projects SET status='draft' WHERE id=?",[one.id]);
    await db.run("UPDATE project_assets SET data=? WHERE project_id=? AND type='pilot_video'",[JSON.stringify({pilotAttempt:'try2'}),one.id]);
    const secondPilot=await readPilot(seriesId,u.id,eps);
    assert.equal(await decidePilot(seriesId,u.id,'try2',secondPilot.cut,true),200);
    assert.equal((await readPilot(seriesId,u.id,eps)).phase,'approved');
    await db.run("DELETE FROM project_assets WHERE project_id=? AND type='pilot_video'",[one.id]);
    assert.equal((await readPilot(seriesId,u.id,eps)).phase,'changed');
    await assert.rejects(()=>claimSeriesSelection(seriesId,u.id,eps,[two],null));
    console.log('OK removing the approved pilot keeps the batch closed');
    console.log('OK pilot rejection blocks subsequent episodes, stale approval and concurrent batch');
    const captions=requireLocal('./app/api/series/[id]/captions/route.ts');
    const [,,lastEpisode]=await requireLocal('./lib/repos/series-repo.ts').listSeriesEpisodes(seriesId,u.id);
    await createAsset({projectId:lastEpisode.id,type:'script',name:'剧本',data:{shots:[
      {shotNumber:1,shotId:'last-line',dialogue:'再会。',characters:['秋'],duration:4},
    ]}});
    const readCaptions=()=>requireLocal('./lib/repos/series-captions.ts').readCaptions(u.id,seriesId,lastEpisode.id);
    const change=(v,patch)=>captions.PATCH(req('PATCH',{project:lastEpisode.id,revision:v.revision,...patch}),ctx);
    const before=await readCaptions();
    const pin={action:'confirm',key:before.lines[0].key,color:'#123456'};
    assert.deepEqual((await Promise.all([change(before,pin),change(before,pin)])).map(r=>r.status).sort(),[200,409]);
    const themed=await change(await readCaptions(),{action:'theme',font:'serif',color:'#ABCDEF'});
    assert.equal(themed.status,200);
    const after=await readCaptions();
    assert.equal(after.colors[0].color,'#123456');
    assert.equal(after.theme.font,'serif');
    console.log('OK subtitle style inheritance, confirmed color and concurrent writers');
    for(const ep of await requireLocal('./lib/repos/series-repo.ts').listSeriesEpisodes(seriesId,u.id))
      assert(await deleteProjectCascade(ep.id,u.id));
    assert.equal((await db.query('SELECT series_id FROM series_facts WHERE series_id=?',[seriesId])).length,0);
    assert.equal((await db.query('SELECT series_id FROM series_looks WHERE series_id=?',[seriesId])).length,0);
    assert.equal((await db.query('SELECT series_id FROM series_caption_styles WHERE series_id=?',[seriesId])).length,0);
    assert.equal((await db.query('SELECT series_id FROM series_pilots WHERE series_id=?',[seriesId])).length,0);
    console.log('OK series story day, earlier reference, stale write and cleanup');
    console.log('OK episode fact ranges, stale writes and final episode deletion');
  }
  {
    const {buildHandoff}=requireLocal('./lib/project-handoff.ts');
    const {restoreHandoff}=requireLocal('./lib/handoff-restore.ts');
    const {listProjectAssets}=requireLocal('./lib/repos/asset-repo.ts');
    const original=await listProjectAssets(id);
    const {zip,index}=await buildHandoff(id,original,false);
    const first=await restoreHandoff(Buffer.from(zip),u.id);
    const second=await restoreHandoff(Buffer.from(zip),u.id);
    assert.notEqual(first.projectId,second.projectId);
    assert.equal(first.missing,1);
    assert.deepEqual(await listProjectAssets(id),original);
    assert.equal((await listProjectAssets(second.projectId))[0].type,'script');
    console.log('OK handoff restores independent copies and leaves the source alone');
    const transfer = requireLocal('./app/api/projects/import-handoff/checkpoint/route.ts');
    const session = crypto.randomUUID();
    async function checkpoint(method) {
      const request = req(method, index);
      request.headers.set('x-wind-session', session);
      request.headers.set('x-wind-import', 'resume-copy');
      const result = await transfer[method](request);
      assert.equal(result.status, 200);
      return result.json();
    }
    assert.deepEqual(await checkpoint('POST'), { saved: [], total: 0 });
    const receipt = await checkpoint('PATCH');
    assert.ok(receipt.projectId);
    assert.deepEqual(await checkpoint('PATCH'), receipt);
    assert.deepEqual(await checkpoint('POST'), receipt);
    assert.deepEqual(await listProjectAssets(id), original);
    console.log('OK handoff checkpoint replay returns one draft');
  }
  {
    const f = require('node:fs');
    const path = require('node:path');
    const folder = f.mkdtempSync(path.join(require('node:os').tmpdir(),'pg-media-index-'));
    const {createProject,deleteProjectCascade} = requireLocal('./lib/repos/project-repo.ts');
    const copy = await createProject({userId:u.id,title:'media index'});
    const context = {params:Promise.resolve({id:copy.id})};
    const routes = requireLocal('./app/api/projects/[id]/media-relink/route.ts');
    const signed = requireLocal('./lib/serve-file-sign.ts').serveFilePathUrl;
    try {
      const original = path.join(folder,'frame.png');
      f.writeFileSync(original,Buffer.from('local inventory example'));
      await requireLocal('./lib/repos/asset-repo.ts').createAsset({
        projectId:copy.id,type:'cover',name:'frame',persistentUrl:signed(original),
      });
      for (let i=0;i<2;i++) {
        const capture = req('POST');
        capture.headers.set('x-wind-relink','remember');
        assert.equal((await (await routes.POST(capture,context)).json()).recorded,1);
      }
      f.unlinkSync(original);
      const missing=await (await routes.GET(req(),context)).json();
      assert.equal(missing.missing.length,1);
      assert.equal(missing.missing[0].full,true);
      assert(!JSON.stringify(missing).includes(folder));
      assert(await deleteProjectCascade(copy.id,u.id));
      assert.equal(await db.get('SELECT project_id FROM project_media_index WHERE project_id=?',[copy.id]),null);
      console.log('OK media index, missing file and project cleanup');
    } finally {
      f.rmSync(folder,{recursive:true,force:true});
    }
  }

  {
    const {createProject,deleteProjectCascade} = requireLocal('./lib/repos/project-repo.ts');
    const {createAsset} = requireLocal('./lib/repos/asset-repo.ts');
    const {GET} = requireLocal('./app/api/projects/[id]/manifest/route.ts');
    const {applyTrackEdits} = requireLocal('./lib/timeline-tracks.ts');
    const {compareManifests} = requireLocal('./lib/manifest-diff.ts');
    const copy = await createProject({userId:u.id,title:'inventory comparison'});
    await createAsset({projectId:copy.id,type:'script',name:'剧本',
      data:{shots:[{shotNumber:1,dialogue:'original text',duration:3}]}});
    const snapshot = async () => {
      const request=req();
      request.headers.set('x-wind-manifest-version','2');
      const response=await GET(request,{params:Promise.resolve({id:copy.id})});
      assert.equal(response.status,200);
      return response.json();
    };
    const original=await snapshot();
    await applyTrackEdits(copy.id,[{trackType:'subtitle',segmentKey:'subtitle-shot-1',customText:'changed text'}]);
    const current=await snapshot();
    const delta=compareManifests(original,current);
    assert.equal(delta.captions.textChanged,true);
    assert.equal(delta.captions.timingChanged,false);
    assert.equal(delta.counts.changed,0);
    assert(!JSON.stringify([original,current,delta]).includes('changed text'));
    assert(await deleteProjectCascade(copy.id,u.id));
    console.log('OK inventory diff, subtitle override without media replacement');
  }

  const summary = await (await requireLocal('./app/api/metrics/route.ts').GET(req())).json();
  assert.equal(typeof summary.projects, 'number');
  assert(summary.projects >= 1);
  assert.equal((await requireLocal('./app/api/cases/route.ts').GET()).status, 200);
  await db.run('UPDATE projects SET director_notes=? WHERE id=?', [JSON.stringify({ grade: 'test' }), id]);
  const cp = await requireLocal('./lib/pipeline-checkpoints.ts').loadCheckpoints(id);
  assert.equal(cp.review.grade, 'test');
  console.log('OK metrics, cases, checkpoints');
  const inv = requireLocal('./app/api/projects/[id]/invite/route.ts');
  const join = requireLocal('./app/api/project-invite/[token]/route.ts');
  const share = requireLocal('./app/api/projects/[id]/share/route.ts');
  const other = await requireLocal('./lib/repos/user-repo.ts').createUser({
    email: crypto.randomUUID() + '@example.invalid',
    passwordHash: 'disabled',
    name: 'guest',
  });
  const queue = requireLocal('./lib/repos/pipeline-job-repo.ts');
  const enqueue = (userId) =>
    queue.enqueuePipelineJob({ type: 'create', userId, projectId: id, payload: {} });
  await enqueue(u.id);
  await enqueue(u.id);
  const claimed = (await Promise.all(Array.from({ length: 6 }, () => queue.claimNextJob()))).filter(Boolean);
  assert.equal(claimed.length, 1);
  const another = await enqueue(other.id);
  assert.equal((await queue.claimNextJob()).id, another.id);
  await queue.completeJob(another.id);
  assert.equal(await queue.claimNextJob(), null);
  await db.run('UPDATE pipeline_jobs SET heartbeat_at = ? WHERE id = ?', [
    new Date(0).toISOString(),
    claimed[0].id,
  ]);
  const recovered = await Promise.all([recoverInWorker(), recoverInWorker()]);
  assert.equal(
    recovered.reduce((s, r) => s + r, 0),
    1,
  );
  const reclaimed = await queue.claimNextJob();
  assert.equal(reclaimed.id, claimed[0].id);
  await queue.completeJob(reclaimed.id);
  await queue.completeJob((await queue.claimNextJob()).id);
  await db.run('DELETE FROM pipeline_jobs WHERE project_id=?', [id]);
  console.log('OK six concurrent claims, orphan recovery, second account');
  const leaseJob=await enqueue(u.id);
  const winners=await Promise.all([recoverInWorker(true),recoverInWorker(true)]);
  assert.deepEqual(winners.sort(),[0,1]);
  assert.deepEqual((await queue.getJobProgressLog(leaseJob.id)).map(e=>e.type),['claimed-once']);
  await db.run('UPDATE pipeline_jobs SET heartbeat_at=? WHERE id=?',[new Date(0).toISOString(),leaseJob.id]);
  assert.equal((await queue.recoverOrphanJobs()).requeued,1);
  const second=await queue.claimNextJob();
  assert.equal(second.attempts,2);
  assert.equal(await queue.heartbeatJob(leaseJob.id,1),false);
  await queue.appendJobProgress(leaseJob.id,{type:'late',data:{}},1);
  assert.equal(await queue.completeJob(leaseJob.id,1),false);
  assert.equal(await queue.failJob(leaseJob.id,'stale',{terminal:true,attempt:1}),'superseded');
  assert.equal((await queue.getPipelineJob(leaseJob.id)).state,'running');
  assert.deepEqual((await queue.getJobProgressLog(leaseJob.id)).map(e=>e.type),['claimed-once']);
  assert.equal(await queue.completeJob(leaseJob.id,2),true);
  await db.run('DELETE FROM pipeline_jobs WHERE id=?',[leaseJob.id]);
  console.log('OK independent worker claims and stale completion fencing');
  {
    const add = (userId, type, payload = {}) => queue.enqueuePipelineJob({ type, projectId: id, userId, payload });
    for (let n=0;n<40;n++) await add(u.id,'pull-sheet');
    const line = await add(other.id,'voice-retake',{shots:[{shotNumber:1}]});
    assert.equal((await queue.claimNextJob()).id,line.id);
    await queue.completeJob(line.id);
    const active = await queue.claimNextJob();
    const competing = await add(other.id,'pull-sheet');
    assert.equal((await queue.claimNextJob()).id,competing.id);
    await queue.completeJob(competing.id);
    const claims = (await Promise.all(Array.from({length:8},()=>queue.claimNextJob()))).filter(Boolean);
    assert.equal(claims.length,1);
    assert.equal(await queue.claimNextJob(),null);
    const pending = await queue.listPipelineJobs({userId:u.id,state:'queued',limit:50});
    assert.equal(pending.length,38);
    assert.ok(pending.every(item=>item.queueReason.includes('等待空位')));
    await queue.completeJob(active.id);
    assert.equal((await queue.claimNextJob()).userId,u.id);
    await db.run('DELETE FROM pipeline_jobs WHERE project_id=?',[id]);
    console.log('OK fair queue under contention and per-account mixed task cap');
  }
  {
    const notices = requireLocal('./lib/repos/job-notice-repo.ts');
    const fetchNotices = () => notices.jobNotices(u.id,false,10);
    await Promise.all(Array.from({length:4},()=>notices.setJobNotice(u.id,'done',true)));
    const item = await enqueue(u.id);
    assert.equal((await queue.claimNextJob()).id,item.id);
    await queue.completeJob(item.id);
    const polls = await Promise.all([fetchNotices(),fetchNotices()]);
    assert.deepEqual(polls[0],polls[1]);
    assert.equal(polls[0].unread,1);
    const notice = polls[0].rows[0];
    assert.equal(notice.type,'job_done');
    assert.equal(await notices.readJobNotice(other.id,notice.id),0);
    const writes = await Promise.all([notices.readJobNotice(u.id,notice.id),notices.readJobNotice(u.id,notice.id)]);
    assert.equal(writes[0]+writes[1],1);
    assert.equal((await fetchNotices()).unread,0);
    await notices.setJobNotice(u.id,'done',false);
    assert.equal((await fetchNotices()).rows.length,0);
    await db.run('DELETE FROM pipeline_jobs WHERE id=?',[item.id]);
    console.log('OK opt-in job notices deduplicate concurrent reads and reject other users');
  }
  const review = requireLocal('./lib/review-status.ts');
  assert(
    (await review.transitionReviewStatus({ projectId: id, actorUserId: u.id, toStatus: 'in_review' })).ok,
  );
  assert(
    !(await review.transitionReviewStatus({ projectId: id, actorUserId: u.id, toStatus: 'approved' })).ok,
  );
  const reviews = await Promise.all(
    [0, 1].map(() =>
      review.transitionReviewStatus({ projectId: id, actorUserId: other.id, toStatus: 'approved' }),
    ),
  );
  assert.equal(reviews.filter((r) => r.ok).length, 1);
  assert.equal((await review.getReviewStatus(id)).status, 'approved');
  console.log('OK review + concurrency');
  const globalAssets = requireLocal('./lib/repos/global-asset-repo.ts');
  for (const type of ['character', 'scene']) {
    const a = await globalAssets.createGlobalAsset({ userId: u.id, type, name: 'global probe' });
    await globalAssets.recordAssetUsage(a.id, u.id, id);
    await assert.rejects(globalAssets.deleteGlobalAsset(a.id, other.id), /Forbidden/);
    assert((await globalAssets.listGlobalAssets({ userId: u.id, type })).some((x) => x.id === a.id));
    assert.equal(await globalAssets.deleteGlobalAsset(a.id, u.id), true);
  }
  console.log('OK global assets');
  const otherToken = requireLocal('./app/api/auth/lib.ts').signToken(other);
  const guest = (method = 'GET', body) =>
    new Request('http://localhost/', { method, body: JSON.stringify(body), headers: { authorization: 'Bearer ' + otherToken } });
  {
    const share = requireLocal('./lib/template-share.ts');
    const projectTemplate = requireLocal('./app/api/projects/[id]/save-template/route.ts');
    const publish = await projectTemplate.POST(req('POST', { visibility: 'public' }), ctx);
    assert.equal(publish.status, 200);
    const market = (await publish.json()).template;
    assert.equal(market.ownerId, undefined);
    const stored = await requireLocal('./lib/repos/template-repo.ts').getTemplate(market.id);
    assert.equal(stored.sourceProjectId, undefined);
    assert.deepEqual(Object.keys(stored.payload), ['style']);
    const a = await globalAssets.createGlobalAsset({
      userId: u.id, type: 'template', name: 'private title', metadata: {
        exampleIdea: 'private prompt', references: ['private image'], styleRecommendation: 'Cinematic',
      },
    });
    const link = await share.createShareToken({ assetId: a.id, ownerUserId: u.id });
    const arg = { params: Promise.resolve({ token: link.token }) };
    const clone = requireLocal('./app/api/templates/shared/[token]/clone/route.ts');
    const result = await clone.POST(guest('POST', {}), arg);
    assert.equal(result.status, 200);
    const copy = await globalAssets.getGlobalAssetById((await result.json()).newAssetId);
    assert.equal(copy.userId, other.id);
    assert.equal(copy.metadata.styleRecommendation, 'Cinematic');
    assert(!JSON.stringify(copy).includes('private'));
    assert(!JSON.stringify(copy).includes(link.token));
    await share.deleteToken(link.token, u.id);
    assert.equal((await clone.POST(guest('POST', {}), arg)).status, 404);
    console.log('OK anonymous template and second account clone');
    const revision = { parent: market.id, duration: '8s', aspect: '9:16', version: 50, previewUrl: 'hidden' };
    const revised = await projectTemplate.POST(req('POST', { visibility: 'public', revision }), ctx);
    assert.equal(revised.status, 200);
    const second = (await revised.json()).template;
    assert.notEqual(second.id, market.id);
    assert.deepEqual(second.defaults, { version: 2, duration: '8s', aspect: '9:16' });
    const repo = requireLocal('./lib/repos/template-repo.ts');
    assert.deepEqual(await repo.getTemplate(market.id), stored);
    const compare = requireLocal('./app/api/templates/[id]/route.ts');
    const pair = await (await compare.GET(new Request('http://localhost/?compare=1'),
      { params: Promise.resolve({ id: second.id }) })).json();
    assert.equal(pair.old.id, market.id);
    assert.equal(pair.current.version, 2);
    const foreign = await repo.saveTemplate({ template: stored, ownerId: other.id, visibility: 'public' });
    const denied = await projectTemplate.POST(req('POST', { visibility: 'public',
      revision: { ...revision, parent: foreign.id } }), ctx);
    assert.equal(denied.status, 404);
    console.log('OK template revision keeps old row and rejects other owners');
  }
  assert.equal((await inv.GET(guest(), ctx)).status, 403);
  const { token: invite } = await (await inv.POST(req('POST', { role: 'viewer' }), ctx)).json();
  const ic = { params: Promise.resolve({ token: invite }) };
  assert.equal((await join.GET(guest(), ic)).status, 200);
  assert.equal((await join.POST(guest('POST'), ic)).status, 200);
  assert.equal((await (await inv.GET(req(), ctx)).json()).collaborators[0].userName, 'guest');
  const comments = requireLocal('./app/api/projects/[id]/comments/route.ts');
  const postComment = () => comments.POST(guest('POST', { targetType: 'project', targetId: id, content: 'probe' }), ctx);
  assert.equal((await postComment()).status, 403);
  assert.equal((await inv.PATCH(req('PATCH', { userId: other.id, role: 'commenter' }), ctx)).status, 200);
  {
    const {requireProjectAccess}=requireLocal('./lib/auth-guard.ts');
    const sharePolicy=requireLocal('./lib/project-share.ts');
    assert.equal((await requireProjectAccess(req(),id,'spend')).ok,true);
    assert.equal((await requireProjectAccess(guest(),id,'export')).ok,false);
    assert.equal(await sharePolicy.updateCollaboratorRole(id,other.id,'editor',u.id),true);
    assert.equal((await requireProjectAccess(guest(),id,'export')).ok,true);
    assert.equal((await requireProjectAccess(guest(),id,'edit')).ok,true);
    assert.equal((await requireProjectAccess(guest(),id,'handoff')).ok,false);
    assert.equal((await requireProjectAccess(guest(),id,'spend')).ok,false);
    const prior=await enqueue(other.id);
    assert.equal(await queue.mayRunJob(prior),false);
    await db.run("UPDATE pipeline_jobs SET state='failed' WHERE id=?",[prior.id]);
    assert.equal(await queue.requeueJob(prior.id,other.id),false);
    await db.run("DELETE FROM pipeline_jobs WHERE id=?",[prior.id]);
    assert.equal(await sharePolicy.updateCollaboratorRole(id,other.id,'commenter',u.id),true);
    const old=await sharePolicy.createProjectShareToken({projectId:id,ownerUserId:u.id,role:'editor'});
    assert.equal(await sharePolicy.revokeProjectShareToken(old.token,u.id,'unrelated'),false);
    assert.equal(await sharePolicy.revokeProjectShareToken(old.token,u.id,id),true);
    assert.equal((await sharePolicy.acceptProjectInvite({token:old.token,userId:other.id})).ok,false);
    assert.equal((await requireProjectAccess(guest(),id,'export')).ok,false);
    console.log('OK project role matrix legacy links and queue spending');
    const card = requireLocal('./app/api/projects/[id]/character-card/route.ts');
    const cardExport = async () => (await (await card.GET(guest(), ctx)).json()).canExport;
    assert.equal(await cardExport(), false);
    assert.equal(await sharePolicy.updateCollaboratorRole(id, other.id, 'editor', u.id), true);
    assert.equal(await cardExport(), true);
    assert.equal(await sharePolicy.updateCollaboratorRole(id, other.id, 'commenter', u.id), true);
    assert.equal(await cardExport(), false);
    const deniedCard = await card.POST(guest('POST', {}), ctx);
    assert.equal(deniedCard.status, 403);
    assert.equal(deniedCard.headers.has('Content-Disposition'), false);
    console.log('OK character card preview and download follow current export rights');
  }
  const posted = await postComment();
  assert.equal(posted.status, 200);
  const { comment } = await posted.json();
  assert.equal(comment.authorUserId, other.id);
  const remove = guest('DELETE');
  remove.nextUrl = new URL('http://localhost/?commentId=' + comment.id);
  assert.equal((await comments.DELETE(remove, ctx)).status, 200);
  console.log('OK viewer, commenter, author');
  assert.equal((await share.POST(guest('POST'), ctx)).status, 403);
  assert.equal((await share.POST(req('POST'), ctx)).status, 200);
  assert.equal((await (await share.GET(req(), ctx)).json()).enabled, true);
  assert.equal((await share.DELETE(req('DELETE'), ctx)).status, 200);
  const del = req('DELETE');
  del.nextUrl = new URL('http://localhost/?userId=' + other.id);
  assert.equal((await inv.DELETE(del, ctx)).status, 200);
  assert.notEqual((await share.GET(guest(), ctx)).status, 200);
  console.log('OK invite, accept, share, remove');
  await db.run('DELETE FROM users WHERE id=?', [other.id]);
  assert.equal((await postComment()).status, 401);
  const detail = requireLocal('./app/api/projects/[id]/route.ts');
  assert.equal((await detail.GET(req(), ctx)).status, 200);
  assert.equal((await detail.PATCH(req('PATCH', { status: 'archived' }), ctx)).status, 200);
  assert.equal((await db.get('SELECT status FROM projects WHERE id=?', [id])).status, 'archived');
  console.log('OK archive');
  await db.run('DELETE FROM projects WHERE id=?', [id]);
}
verify()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(
      'PG route verification failed. Check PG_TEST_URL, schema permissions and the last completed step.',
      e?.code || e?.name,
    );
    process.exit(1);
  });
