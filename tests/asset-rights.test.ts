import { it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { GET, PATCH } from '@/app/api/projects/[id]/asset-rights/route';
import { GET as exportVideo } from '@/app/api/projects/[id]/export/route';
import { createAsset, updateAsset } from '@/lib/repos/asset-repo';
import { deleteProjectCascade } from '@/lib/repos/project-repo';
import { validExpiry, rightsState, type RightsReport } from '@/lib/asset-rights';
const actor = vi.hoisted(() => ({ sub: '' }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => actor }));

it.each(['2025-02-29', '2024-13-01', '1', ' 2026-01-01', '2026-02-30', '2024-02-29T00:00:00Z', null, 12])(
  'rejects invalid dates %#',
  (s) => expect(validExpiry(s)).toBe(false),
);
it('keeps an inclusive expiry date and applies the declared use', () => {
  const saved = { fingerprint: 'a', scope: 'public' as const, expires: '2024-02-29' };
  expect(validExpiry(saved.expires)).toBe(true);
  expect(rightsState('2024-02-29', 'public', 'a', saved)).toBe('ok');
  expect(rightsState('2024-02-29', 'commercial', 'a', saved)).toBe('limited');
  expect(rightsState('2024-03-01', 'internal', 'a', saved)).toBe('expired');
  expect(rightsState('2024-01-01', 'public', 'b', saved)).toBe('changed');
});
async function project() {
  const owner = nanoid(),
    viewer = nanoid(),
    stranger = nanoid(),
    id = nanoid();
  for (const uid of [owner, viewer, stranger])
    db.prepare(
      "INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'','Test','member',?)",
    ).run(uid, uid + '@example.invalid', now());
  db.prepare(
    "INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'Test','completed',?,?)",
  ).run(id, owner, now(), now());
  db.prepare(
    "INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,'viewer',?)",
  ).run(nanoid(), id, viewer, now());
  actor.sub = owner;
  const ctx = { params: Promise.resolve({ id }) },
    url = 'http://localhost/api/projects/' + id;
  const read = () => GET(new Request(url + '/asset-rights'), ctx);
  const report = async () => (await (await read()).json()) as RightsReport;
  const save = (record: unknown) =>
    PATCH(new Request(url + '/asset-rights', { method: 'PATCH', body: JSON.stringify(record) }), ctx);
  const download = (query = '') => exportVideo(new NextRequest(url + '/export?type=mp4' + query), ctx);
  return { owner, viewer, stranger, id, read, report, save, download };
}
it('keeps historical exports readable, checks explicit public use again and isolates registrations', async () => {
  const { owner, viewer, stranger, id, read, report, save, download } = await project();
  const media = await createAsset({
    projectId: id,
    type: 'final_video',
    name: '成片',
    mediaUrls: ['https://example.invalid/final.mp4'],
  });
  const [row] = (await report()).rows;
  expect(row.state).toBe('missing');
  expect((await download()).headers.get('X-Wind-Rights-Pending')).toBe('1');
  expect((await download('&purpose=public')).status).toBe(409);
  const record = { ...row, source: '自制-03', scope: 'public', expires: '' };
  for (const wrong of [
    { source: 'https://example.invalid' },
    { scope: 'any' },
    { expires: '2025-02-29' },
    { revision: -1 },
  ]) {
    expect((await save({ ...record, ...wrong })).status).toBe(400);
  }
  expect((await save(record)).status).toBe(200);
  expect((await save(record)).status).toBe(409);
  expect((await download('&purpose=public')).status).toBe(302);
  expect((await download('&purpose=commercial')).status).toBe(409);
  expect((await report()).rows[0].source).toBe('自制-03');
  actor.sub = viewer;
  const view = await report();
  expect(view.editable).toBe(false);
  expect(JSON.stringify(view)).not.toMatch(/自制-03|example.invalid/);
  expect((await save(record)).status).toBe(403);
  actor.sub = stranger;
  expect((await read()).status).toBe(403);
  expect((await save(record)).status).toBe(403);
  actor.sub = owner;
  expect((await save({ ...record, revision: 1, expires: '2000-01-01' })).status).toBe(200);
  expect((await report()).rows[0].state).toBe('expired');
  expect((await download('&purpose=public')).status).toBe(409);
  expect((await download('&purpose=internal')).status).toBe(302);
  await updateAsset(media.id, { mediaUrls: ['https://example.invalid/new.mp4'] });
  expect((await report()).rows[0].state).toBe('changed');
  expect((await save({ ...record, revision: 2 })).status).toBe(409);
  expect(await deleteProjectCascade(id, owner)).toBe(true);
  expect(db.prepare('SELECT * FROM project_asset_rights WHERE project_id=?').get(id)).toBeUndefined();
});
it('covers the current storyboard, individual slots and linked library assets of the project owner only', async () => {
  const { owner, stranger, id, report } = await project();
  const old = await createAsset({
    projectId: id,
    type: 'storyboard',
    shotNumber: 1,
    name: 'old',
    mediaUrls: ['old.png'],
  });
  db.prepare("UPDATE project_assets SET created_at='2001-01-01' WHERE id=?").run(old.id);
  await createAsset({
    projectId: id,
    type: 'storyboard',
    shotNumber: 1,
    name: 'current',
    mediaUrls: ['a.png', 'b.png'],
  });
  for (const user of [owner, stranger])
    db.prepare(
      "INSERT INTO global_assets(id,user_id,type,name,referenced_by_projects,created_at,updated_at) VALUES(?,?,'prop',?,?,?,?)",
    ).run(nanoid(), user, user === owner ? 'bell' : 'foreign', JSON.stringify([id]), now(), now());
  const actual = await report();
  expect(actual.rows.map((r) => r.name)).toEqual(['bell', 'current', 'current']);
  expect(new Set(actual.rows.map((r) => r.ref)).size).toBe(3);
});

it.each(['withdrawn', 'replaced', 'removed', 'viewer', 'commenter'] as const)(
  'rechecks public use and export permission after transcoding (%s)',
  async (change) => {
    const { id, viewer, report, save, download } = await project();
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const { serveFilePathUrl } = await import('@/lib/serve-file-sign');
    const codec = await import('@/lib/video-transcode');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'rights-'));
    const file = path.join(dir, 'test.mp4');
    const transcode = vi.spyOn(codec, 'transcodeToResolution');
    try {
      await writeFile(file, 'mock');
      const video = await createAsset({
        projectId: id,
        type: 'final_video',
        name: '成片',
        mediaUrls: [serveFilePathUrl(file)],
      });
      const [row] = (await report()).rows;
      const license = { ...row, source: '自制', scope: 'public', expires: '' };
      expect((await save(license)).status).toBe(200);
      const downgrade = change === 'viewer' || change === 'commenter';
      if (downgrade) {
        db.prepare("UPDATE project_collaborators SET role='editor' WHERE project_id=? AND user_id=?").run(id,viewer);
        actor.sub = viewer;
      }
      transcode.mockImplementationOnce(async () => {
        if (downgrade)
          db.prepare('UPDATE project_collaborators SET role=? WHERE project_id=? AND user_id=?').run(change,id,viewer);
        if (change === 'withdrawn') await save({ ...license, revision: 1, scope: 'internal' });
        if (change === 'replaced')
          await updateAsset(video.id, { mediaUrls: ['https://example.invalid/replaced.mp4'] });
        if (change === 'removed') db.prepare('DELETE FROM project_assets WHERE id=?').run(video.id);
        return { outputPath: file, resolution: '720p', cached: false, elapsedMs: 1, fileSize: 4 };
      });
      const result = await download('&purpose=public&resolution=720p');
      expect(transcode).toHaveBeenCalledOnce();
      const bytes = Buffer.from(await result.arrayBuffer());
      expect(result.status).toBe(downgrade ? 403 : 409);
      expect(bytes.toString()).not.toContain('mock');
      expect(result.headers.get('location')).toBeNull();
      expect(result.headers.get('content-disposition')).toBeNull();
    } finally {
      transcode.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  },
);


it('withholds a remote MP4 redirect if export rights change during license checks', async () => {
  const { id, viewer, download } = await project();
  await createAsset({ projectId: id, type: 'final_video', name: '成片', mediaUrls: ['https://example.invalid/film.mp4'] });
  db.prepare("UPDATE project_collaborators SET role='editor' WHERE project_id=? AND user_id=?").run(id, viewer);
  actor.sub = viewer;
  const assets = await import('@/lib/repos/asset-rights');
  const readRights = assets.projectRights;
  const spy = vi.spyOn(assets, 'projectRights').mockImplementationOnce(async (...args) => {
    const report = await readRights(...args);
    db.prepare("UPDATE project_collaborators SET role='viewer' WHERE project_id=? AND user_id=?").run(id, viewer);
    return report;
  });
  try {
    const response = await download('&purpose=internal');
    expect(spy).toHaveBeenCalledOnce();
    expect(response.status).toBe(403);
    expect(response.headers.has('location')).toBe(false);
    expect(await response.text()).not.toContain('example.invalid');
  } finally {
    spy.mockRestore();
  }
});

it('previews cross-scene fields and rejects outdated receipts after rights or script changes',async()=>{
  const {owner,viewer,stranger,id,save,report}=await project();
  const {POST}=await import('@/app/api/projects/[id]/copy-shot/route');
  const {scriptAssetRevision}=await import('@/lib/polish-revision');
  const {getAsset}=await import('@/lib/repos/asset-repo');
  const data={shots:[
    {shotNumber:5,shotId:'one',sceneDescription:'门口',cameraAngle:'低机位',dialogue:'走吧',characters:['乙'],imageUrl:'private-ref'},
    {shotNumber:7,shotId:'two',sceneDescription:'广场',cameraAngle:'俯拍',duration:3,characters:['甲']},
  ]};
  const script=await createAsset({projectId:id,type:'script',name:'剧本',data});
  const read=async()=>JSON.parse((await getAsset(script.id))!.data!);
  await createAsset({projectId:id,type:'storyboard',shotNumber:5,name:'门口分镜',mediaUrls:['https://example.invalid/source']});
  await createAsset({projectId:id,type:'storyboard',shotNumber:8,name:'其他镜头',mediaUrls:['https://example.invalid/other']});
  const input={assetId:script.id,from:0,to:1,groups:['camera'],purpose:'commercial',revision:scriptAssetRevision(JSON.stringify(data))};
  const post=(options:Record<string,unknown>={})=>POST(new Request('http://localhost/',{method:'POST',
    body:JSON.stringify({...input,mode:'preview',...options})}),{params:Promise.resolve({id})});
  for (const user of [viewer,stranger]){actor.sub=user;expect((await post()).status).toBe(403);}
  actor.sub=owner;
  expect((await post({from:1})).status).toBe(400);
  expect((await post({groups:['camera','imageUrl']})).status).toBe(400);
  expect((await post({assetId:nanoid()})).status).toBe(404);
  expect((await post({mode:'apply'})).status).toBe(409);
  const a=await (await post()).json();
  expect(a.issues).toEqual([expect.objectContaining({name:'门口分镜',state:'missing',shot:5})]);
  expect(a.edits).toEqual([{label:'角度',before:'俯拍',after:'低机位'}]);
  const [row]=(await report()).rows;
  expect((await save({...row,scope:'internal',source:'internal record',expires:''})).status).toBe(200);
  expect((await post({mode:'apply',receipt:a.receipt})).status).toBe(409);
  const b=await (await post()).json();
  expect(b.issues[0].state).toBe('limited');
  expect(JSON.stringify(b)).not.toMatch(/example\.invalid|private-ref|internal record|其他镜头/);
  expect((await post({mode:'apply',receipt:b.receipt,groups:['dialogue']})).status).toBe(409);
  expect(await read()).toEqual(data);
  const confirm={mode:'apply',receipt:b.receipt};
  expect((await post(confirm)).status).toBe(200);
  expect((await post(confirm)).status).toBe(409);
  expect((await read()).shots).toEqual([data.shots[0],{...data.shots[1],cameraAngle:'低机位'}]);
  expect((await report()).rows).toHaveLength(2);
});

it('exports only cleared local storyboards, strips metadata and rejects outsiders', async () => {
  const { GET: sheets } = await import('@/app/api/projects/[id]/review-sheets/route');
  const { serveFilePathUrl } = await import('@/lib/serve-file-sign');
  const { default: sharp } = await import('sharp');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { id, owner, viewer, stranger, save, report } = await project();
  const folder = await mkdtemp(join(tmpdir(), 'wc-sheet-'));
  const read = () => sheets(new Request('http://localhost'), {params: Promise.resolve({id})});
  try {
    expect((await read()).status).toBe(404);
    const path = join(folder, 'internal.png');
    await sharp({ create: {width: 800, height: 200, channels: 3, background: 'red'} })
      .withExif({IFD0:{Artist:'fixture-only'}}).png().toFile(path);
    await createAsset({projectId:id, type:'script', name:'剧本', data:{shots:[
      {shotNumber:4, duration:2, dialogue:'你好', scriptSource:{scene:3}},
      {shotNumber:1, dialogue:'https://example.invalid/private'},
    ]}});
    await createAsset({projectId:id, type:'storyboard', name:'board', shotNumber:4,
      mediaUrls:[serveFilePathUrl(path)], data:{duration:5}});
    expect(await (await read()).text()).not.toContain('<img');
    const [row] = (await report()).rows;
    expect((await save({...row, source:'自制', scope:'internal', expires:''})).status).toBe(200);
    actor.sub = stranger;
    expect((await read()).status).toBe(403);
    actor.sub = viewer;
    expect((await read()).status).toBe(403);
    db.prepare("UPDATE project_collaborators SET role='commenter' WHERE project_id=? AND user_id=?").run(id,viewer);
    expect((await read()).status).toBe(403);
    db.prepare("UPDATE project_collaborators SET role='editor' WHERE project_id=? AND user_id=?").run(id,viewer);
    const r = await read();
    expect(r.status).toBe(200);
    expect(r.headers.get('Cache-Control')).toContain('no-store');
    expect(r.headers.get('Content-Disposition')).toContain('attachment');
    const body = await r.text();
    expect(body).toContain('第 4 镜 · 5 秒');
    expect(body).toContain('第 3 场');
    expect(body).toContain('你好');
    expect(body.indexOf('第 1 镜')).toBeLessThan(body.indexOf('第 4 镜'));
    expect(body).not.toMatch(/internal.png|example.invalid|serve-file|fixture-only/);
    const image = Buffer.from(body.match(/base64,([^"]+)/)?.[1] ?? '', 'base64');
    const meta = await sharp(image).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(600);
    expect(meta.exif).toBeUndefined();
  } finally {
    await rm(folder, {recursive:true, force:true});
    await deleteProjectCascade(id,owner);
  }
});


it.each(['withdraw','renew','replace','supersede','script','remove viewer','downgrade to commenter','downgrade to viewer'])(
  'checks access, current picture and rights again after rendering a thumbnail (%s)', async change => {
    const { GET: sheets } = await import('@/app/api/projects/[id]/review-sheets/route');
    const media = await import('@/lib/handoff-media');
    const { default: sharp } = await import('sharp');
    const { id, owner, viewer, save, report } = await project();
    const draw = vi.spyOn(media,'readLocalMedia');
    try {
      const shot = {projectId:id, type:'storyboard', name:'board', shotNumber:4, mediaUrls:['/api/serve-file?key=sample']};
      const board = await createAsset(shot);
      const [row] = (await report()).rows;
      expect((await save({...row,source:'自制',scope:'internal',expires:''})).status).toBe(200);
      const bytes = await sharp({create:{width:10,height:10,channels:3,background:'red'}}).png().toBuffer();
      db.prepare("UPDATE project_collaborators SET role='editor' WHERE project_id=? AND user_id=?").run(id,viewer);
      actor.sub = viewer;
      draw.mockImplementationOnce(async () => {
        if (change === 'withdraw') db.prepare('DELETE FROM project_asset_rights WHERE project_id=?').run(id);
        if (change === 'renew') db.prepare('UPDATE project_asset_rights SET revision=revision+1 WHERE project_id=?').run(id);
        if (change === 'script') await createAsset({projectId:id,type:'script',name:'new script',data:{shots:[{shotNumber:4,dialogue:'new text'}]}});
        if (change === 'replace') await updateAsset(board.id,{mediaUrls:['/api/serve-file?key=other']});
        if (change === 'supersede') {
          db.prepare("UPDATE project_assets SET created_at='2020-01-01' WHERE id=?").run(board.id);
          await createAsset({...shot,mediaUrls:['/api/serve-file?key=new']});
        }
        if (change === 'downgrade to commenter' || change === 'downgrade to viewer') {
          const seat = change === 'downgrade to commenter' ? 'commenter' : 'viewer';
          db.prepare('UPDATE project_collaborators SET role=? WHERE project_id=? AND user_id=?').run(seat,id,viewer);
        }
        if (change === 'remove viewer') db.prepare('DELETE FROM project_collaborators WHERE project_id=? AND user_id=?').run(id,viewer);
        return {state:'ready',bytes};
      });
      const response = await sheets(new Request('http://localhost'),{params:Promise.resolve({id})});
      expect(draw).toHaveBeenCalledOnce();
      const lostExport = change === 'remove viewer' || change.startsWith('downgrade to ');
      expect(response.status).toBe(lostExport ? 403 : 409);
      expect(response.headers.get('Content-Disposition')).toBeNull();
      expect(await response.text()).not.toContain('base64');
    } finally {
      draw.mockRestore();
      await deleteProjectCascade(id,owner);
    }
  },
);

it('ties film approvals to the current board, main shot and individual video revision', async () => {
  const {PATCH: decide}=await import('@/app/api/projects/[id]/board-lock/route');
  const {GET: load}=await import('@/app/api/projects/[id]/route');
  const {id,owner,viewer,stranger}=await project();
  const ctx={params:Promise.resolve({id})};
  const read=async()=>((await (await load(new Request('http://localhost'),ctx)).json()).boardChecks)[0];
  const save=(input:unknown)=>decide(new Request('http://localhost',{method:'PATCH',body:JSON.stringify(input)}),ctx);
  try {
    const script=await createAsset({projectId:id,type:'script',name:'剧本',data:{shots:[{shotNumber:2,dialogue:'开门'}]}});
    const board=await createAsset({projectId:id,type:'storyboard',name:'current',shotNumber:2,mediaUrls:['https://example.invalid/a.png']});
    const clip=async(name:string,data={})=>createAsset({projectId:id,type:'video',name,shotNumber:2,data,
      mediaUrls:['https://example.invalid/'+name+'.mp4']});
    const a=await clip('a'), b=await clip('b'), temp=await clip('draft',{isAnimatic:true});
    const still=await createAsset({projectId:id,type:'video',name:'still',shotNumber:2,
      mediaUrls:['https://video.example.invalid/thumb.png?filename=take.mp4']});
    const row=await read();
    expect(JSON.stringify(row)).not.toMatch(/example.invalid|开门/);
    expect((await save(null)).status).toBe(400);
    const action={...row,action:'lock'};
    actor.sub=viewer;
    expect((await save(action)).status).toBe(403);
    actor.sub=stranger;
    expect((await save(action)).status).toBe(403);
    actor.sub=owner;
    const results=await Promise.all([save(action),save(action)]);
    expect(results.map(r=>r.status).sort()).toEqual([200,409]);
    const locked=await read();
    expect(locked.state).toBe('locked');
    expect(locked.videos.find((v:any)=>v.id===temp.id)).toMatchObject({reviewed:false,blocked:'placeholder'});
    expect(locked.videos.find((v:any)=>v.id===still.id)).toMatchObject({reviewed:false,blocked:'missing'});
    for(const video of [temp.id,still.id,'foreign']){
      expect((await save({...locked,action:'approve',video})).status).toBe(409);
    }
    for(const video of [a.id,b.id]){
      expect((await save({...await read(),action:'approve',video})).status).toBe(200);
    }
    const confirmed=await read();
    expect(confirmed.videos.filter((v:any)=>v.reviewed)).toHaveLength(2);
    await updateAsset(board.id,{data:{boardNotes:{focus:[]}}});
    expect(await read()).toEqual(confirmed);
    await updateAsset(a.id,{mediaUrls:['https://example.invalid/retake.mp4']});
    const retake=await read();
    expect(retake.videos.filter((v:any)=>v.reviewed)).toEqual([{id:b.id,reviewed:true}]);
    expect((await save({...confirmed,action:'unlock'})).status).toBe(409);
    expect((await save({...retake,action:'return',video:b.id})).status).toBe(200);
    expect((await save({...await read(),action:'approve',video:b.id})).status).toBe(200);
    await updateAsset(script.id,{data:{shots:[{shotNumber:2,dialogue:'关门'}]}});
    expect((await read()).state).toBe('changed');
    expect((await save({...await read(),action:'lock'})).status).toBe(200);
    expect((await read()).videos.some((v:any)=>v.reviewed)).toBe(false);
    await createAsset({projectId:id,type:'storyboard',name:'new',shotNumber:2,mediaUrls:['https://example.invalid/b.png']});
    expect((await read()).state).toBe('changed');
  } finally {
    await deleteProjectCascade(id,owner);
    expect(db.prepare('SELECT 1 FROM project_board_locks WHERE project_id=?').get(id)).toBeUndefined();
  }
});
