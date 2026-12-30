/**
 * v13.35 —— 3D 模型素材库:真库、真存储、真接口。重点是「同一件东西不做第二遍」:
 * 同一个文件只存一份、按镜头描述先推荐库里已有的、用过的记得住、存进去的文件不会被定时清理删掉。
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let who = 'u-1335';
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => (who ? { sub: who } : null) }));
vi.mock('@/lib/auth-guard', async (orig) => ({ ...(await orig<object>()), requireProjectAccess: vi.fn(async () => ({ ok: true, userId: who })) }));

import { unzipSync, strFromU8 } from 'fflate';
import { POST as recover } from '@/app/api/stage-models/[id]/recover/route';
import { GET as health } from '@/app/api/stage-models/[id]/health/route';
import { GET as similarModels } from '@/app/api/stage-models/[id]/similar/route';
import { GET as partList } from '@/app/api/stage-models/[id]/parts/route';
import { GET as compareModels } from '@/app/api/stage-models/compare/route';
import { renderModelPair } from '@/lib/stage-model-render';
import { GET as exportBlender } from '@/app/api/stage-models/[id]/blender/route';
import { revisionState } from '@/lib/model-revision';
import { switchPropGrade } from '@/lib/stage-grade';
import { db, now } from '@/lib/db';
import { GET, POST } from '@/app/api/stage-models/route';
import { GET as REFERENCES, PATCH, DELETE } from '@/app/api/stage-models/[id]/route';
import { GET as STAGE_GET, POST as STAGE_POST } from '@/app/api/projects/[id]/stage/route';
import { createStageModel, listStageModels } from '@/lib/repos/stage-model-repo';
import { BUILTIN_MODELS, guessGrade, guessRealSize, modelMatchScore, placeModel, rankModels, suggestForShot, cleanTags, toModelRef, type StageModel } from '@/lib/stage-models';
import { collectStorageReferences, extractReferences } from '@/lib/storage-references';
import { cleanup } from '@/lib/asset-storage';
import { LOCAL_STORAGE_ROOT, contentHashKey, storagePut } from '@/lib/storage';
import { loadStageMesh } from '@/lib/stage-model-files';
import { propFootprint } from '@/lib/stage-props';
import { boxGlb } from './helpers/make-glb';
import { multipart } from './helpers/multipart';

const PID = `p1335-${Date.now()}`;
let seq = 0;
/** 每次都不一样大,免得撞上别的用例已经传过的 */
const freshGlb = (h = 0.9) => boxGlb(0.5 + ++seq / 1000 + Math.random() / 1e4, h, 0.4);
const upload = async (buf: Buffer, fields: Record<string, string> = {}, name = '木凳.glb') => {
  const res = await POST(new Request('http://t/api/stage-models', { method: 'POST', ...multipart(fields, { buf, name }) } as any) as any);
  return { status: res.status, body: await res.json() };
};
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const patch = async (id: string, body: unknown) => {
  const res = await PATCH(new Request('http://t/x', { method: 'PATCH', body: JSON.stringify(body) }) as any, params(id));
  return { status: res.status, body: await res.json() };
};
const list = async (qs = '') => (await GET(new Request(`http://t/api/stage-models${qs}`) as any)).json();

// jsdom 换掉了全局 File / Blob,Node 的 multipart 解析器只认原生的(生产跑在 Node 里,不受影响)
const jsdomGlobals = { File: globalThis.File, Blob: globalThis.Blob };
beforeAll(() => { Object.assign(globalThis, { File: NodeFile, Blob: NodeBlob }); });
afterAll(() => { Object.assign(globalThis, jsdomGlobals); });

beforeAll(() => {
  for (const u of ['u-1335', 'u-other']) db.prepare(`INSERT OR IGNORE INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, 'x', ?, 'user', ?)`).run(u, `${u}@test.local`, u, now());
  db.prepare(`INSERT OR IGNORE INTO projects (id, user_id, title, status, aspect, created_at, updated_at) VALUES (?, 'u-1335', 'v13.35', 'draft', '16:9', ?, ?)`).run(PID, now(), now());
});
beforeEach(() => { who = 'u-1335'; });

describe('上传入库', () => {
  it('检查 → 落盘 → 缩略图 → 入库,量出来的数据对得上', async () => {
    const buf = freshGlb(0.9);
    const { status, body } = await upload(buf, { category: 'prop', tags: '凳子,木凳、凳子' });
    expect(status).toBe(201);
    const m: StageModel = body.model;
    expect(m).toMatchObject({ name: '木凳', category: 'prop', grade: 'white', triangles: 12, textures: 0, usedCount: 0, solid: true, tags: ['凳子', '木凳'] });
    expect(m.size.h).toBeCloseTo(0.9, 3);
    expect(m.url).toBe(`/api/serve-file?key=${contentHashKey(buf)}`);
    expect(fs.readFileSync(path.join(LOCAL_STORAGE_ROOT, `${contentHashKey(buf)}.glb`)).equals(buf)).toBe(true);
    const thumb = fs.readFileSync(path.join(LOCAL_STORAGE_ROOT, `${m.thumbnail.match(/key=(\w+)/)![1]}.png`));
    expect(thumb.subarray(1, 4).toString()).toBe('PNG');
  });

  it('**同一个文件再传一次:返回原来那件,不覆盖用户改过的名字**', async () => {
    const buf = freshGlb();
    const a = await upload(buf);
    await patch(a.body.model.id, { name: '我的凳子' });
    const b = await upload(buf, {}, '另一个名字.glb');
    expect(b.status).toBe(200);
    expect(b.body.reused).toBe(true);
    expect(b.body.model).toMatchObject({ id: a.body.model.id, name: '我的凳子' });
  });

  it('两个请求同时传同一个文件,也只有一行', async () => {
    const buf = freshGlb();
    const before = (await listStageModels(who)).length;
    const [a, b] = await Promise.all([upload(buf), upload(buf)]);
    expect(a.body.model.id).toBe(b.body.model.id);
    expect((await listStageModels(who)).length).toBe(before + 1);
  });

  it('同一个文件两个用户各有一条,互相看不见、也动不了', async () => {
    const buf = freshGlb();
    const mine = (await upload(buf)).body.model;
    who = 'u-other';
    const theirs = await upload(buf);
    expect(theirs.body.reused).toBe(false);
    expect((await list()).models.map((m: StageModel) => m.id)).not.toContain(mine.id);
    expect((await patch(mine.id, { name: '抢过来' })).status).toBe(404);
    expect((await DELETE(new Request('http://t/x', { method: 'DELETE' }) as any, params(mine.id))).status).toBe(404);
  });

  it.each([
    ['坏文件', Buffer.from('not a glb at all, just some text'), {}, /不是 GLB/],
    ['分类乱写', freshGlb(), { category: 'animal' }, /分类只能是/],
    ['英文名填了中文', freshGlb(), { promptEn: '红椅子' }, /只能用英文/],
    ['尺寸离谱', freshGlb(), { measureM: '9999' }, /0\.01–300/],
  ])('拒收:%s', async (_n, buf, fields, msg) => {
    const before = (await listStageModels(who)).length;
    const r = await upload(buf, fields as Record<string, string>);
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(msg);
    expect((await listStageModels(who)).length).toBe(before);
  });

  it('声明的大小超限:读正文之前就拒', async () => {
    const res = await POST(new Request('http://t/x', { method: 'POST', headers: { 'content-length': String(90 * 1024 * 1024) }, body: 'x' }) as any);
    expect(res.status).toBe(413);
  });

  it('**没声明大小、边传边灌**:读到上限就停,不等它传完', async () => {
    let sent = 0;
    const chunk = new Uint8Array(1024 * 1024);
    const body = new ReadableStream({ pull(c) { if (sent >= 400) c.close(); else { sent++; c.enqueue(chunk); } } });
    const res = await POST(new Request('http://t/x', { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=x' }, body, duplex: 'half' } as any) as any);
    expect(res.status).toBe(413);
    expect(sent, '400MB 只读了四十几 MB').toBeLessThan(45);
  });

  it('没登录:读写都 401', async () => {
    who = '';
    expect((await upload(freshGlb())).status).toBe(401);
    expect((await GET(new Request('http://t/api/stage-models') as any)).status).toBe(401);
    expect((await patch('x', {})).status).toBe(401);
  });

  it('上传时填了实际尺寸:高按填的,宽深等比', async () => {
    const r = await upload(boxGlb(50, 100, 25 + Math.random() / 100), { measureM: '1.8', category: 'character' });
    expect(r.body.model.size.h).toBeCloseTo(1.8, 3);
    expect(r.body.model.size.w).toBeCloseTo(0.9, 3);
    expect(r.body.model.size.d).toBeCloseTo(0.45, 2);
  });
});

describe('修改', () => {
  it('校准高度不允许其他轴超过导演台可保存的 300 米，拒绝时不写入', async () => {
    const m: StageModel = (await upload(boxGlb(4, 1, 0.4321), { fileUnit: 'm' })).body.model;
    expect((await patch(m.id, { measureM: 76, name: '超限' })).status).toBe(400);
    expect((await patch(m.id, { modelGroup: '展台' })).body.model).toMatchObject({ size: m.size, name: m.name });
    expect((await patch(m.id, { measureM: 75 })).body.model.size.w).toBe(300);
  });

  it('改尺寸等比、改朝向会重画缩略图、没给的字段不动', async () => {
    const m: StageModel = (await upload(boxGlb(1 + Math.random() / 1000, 0.5, 0.2), { promptEn: 'plank' })).body.model;
    const bigger = (await patch(m.id, { measureM: m.size.h * 2 })).body.model as StageModel;
    expect(bigger.size.w).toBeCloseTo(m.size.w * 2, 3);
    expect(bigger).toMatchObject({ promptEn: 'plank', thumbnail: m.thumbnail, name: m.name });
    const turned = (await patch(m.id, { yawOffsetDeg: 90 })).body.model as StageModel;
    expect(turned.yawOffsetDeg).toBe(90);
    expect(turned.thumbnail).not.toBe(m.thumbnail);
  });
  it('清空英文名是合法的(= 不进提示词);空名字不行', async () => {
    const m = (await upload(freshGlb(), { promptEn: 'stool' })).body.model;
    expect((await patch(m.id, { promptEn: '' })).body.model.promptEn).toBe('');
    expect((await patch(m.id, { name: '  ' })).status).toBe(400);
  });
});

describe('摆进镜头:记得用过、草图跟着变、删了素材不影响已摆的镜头', () => {
  const stage = async (body: Record<string, unknown>) => {
    const res = await STAGE_POST(new Request('http://t/s', { method: 'POST', body: JSON.stringify({ camera: { x: 0, z: 0, yawDeg: 0 }, actors: [{ id: 'a0', name: '林晚', x: 0, z: 5 }], ...body }) }) as any, params(PID));
    return { status: res.status, body: await res.json() };
  };
  const read = async (shot: number) => (await STAGE_GET(new Request(`http://t/s?shot=${shot}`) as any, params(PID))).json();

  it('flags valid JSON without scene data as unreadable while preserving real references', async () => {
    const { model } = (await upload(freshGlb())).body;
    const items = ['null', '[]', '42', '{}', '{"actors":"invalid"}'];
    const put = db.prepare(`INSERT INTO project_assets
      (id, project_id, type, name, shot_number, data, media_urls, version, created_at, updated_at)
      VALUES (?,?, 'stage-scene', 'test', ?, ?, '[]', 1, ?, ?)`);
    const ids = items.map(() => crypto.randomUUID());
    try {
      items.forEach((data, i) => put.run(ids[i], PID, 120+i, data, now(), now()));
      expect((await stage({ shotNumber: 119, props: [placeModel(model, [])] })).status).toBe(200);
      const result = await health(new Request('http://t/health'), params(model.id));
      expect((await result.json()).references).toEqual({ shots: 1, stale: 0, unreadable: items.length });
    } finally {
      for (const id of ids) db.prepare('DELETE FROM project_assets WHERE id=?').run(id);
    }
  });

  it('does not list stale node names after the cached file has been replaced', async () => {
    const source = freshGlb();
    const { model } = (await upload(source)).body;
    expect(await loadStageMesh(model.url)).not.toBeNull();
    const file = path.join(LOCAL_STORAGE_ROOT, contentHashKey(source) + '.glb');
    try {
      fs.writeFileSync(file, freshGlb());
      const result = await partList(new Request('http://t/parts'), params(model.id));
      expect(result.status).toBe(409);
      expect(await result.json()).not.toHaveProperty('parts');
    } finally {
      fs.writeFileSync(file, source);
    }
  });

  it('rolls back a replacement preview if the model changed while the archive was being read', async () => {
    const { reconnectModel, RecoveryConflict } = await import('@/lib/model-recovery');
    const { model } = (await upload(freshGlb())).body;
    expect((await patch(model.id, { modelGroup: '归档后改组' })).status).toBe(200);
    await expect(reconnectModel(who, model, '/api/serve-file?key=' + 'a'.repeat(32), true))
      .rejects.toBeInstanceOf(RecoveryConflict);
    const refreshed = (await listStageModels(who)).find(m => m.id === model.id)!;
    expect(refreshed).toMatchObject({ thumbnail: model.thumbnail, modelGroup: '归档后改组' });
    expect(await reconnectModel(who, refreshed, refreshed.thumbnail, false)).toBe(0);
  });

  it('keeps shot-specific lighting when changing cameras and rejects invalid replacements before writing', async () => {
    const shotNumber = 85;
    const lightRig = { version: 1, key: 1.8, fill: 0.5, ambient: 0 };
    const source = await stage({shotNumber, lighting:'warm', lightRig:{...lightRig, other:'omit'}});
    expect(source.body.directive).toContain('warm amber key light 1.8, fill light 0.5, ambient light 0');
    const first = (await read(shotNumber)).scene;
    expect(first.lightRig).toEqual(lightRig);
    const { reuseStageSetup } = await import('@/lib/stage-blocking');
    const second = reuseStageSetup(first, {camera:{x:3,z:2,yawDeg:0}, actors:[]}, true);
    expect((await stage({...second,shotNumber})).status).toBe(200);
    expect((await read(shotNumber)).scene).toMatchObject({camera:{x:3},lighting:'warm',lightRig});
    expect((await stage({shotNumber,lightRig:{...lightRig,version:2}})).status).toBe(400);
    expect((await read(shotNumber)).scene.lightRig).toEqual(lightRig);
    expect((await stage({shotNumber:86,lightRig:{...lightRig,fill:0}})).status).toBe(200);
    expect((await read(shotNumber)).scene.lightRig.fill).toBe(0.5);
    expect((await stage({shotNumber})).status).toBe(200);
    expect((await read(shotNumber)).scene.lightRig).toBeUndefined();
  });

  it('round trips a camera path without prompt changes and rejects invalid edits before writing',async()=>{
    const shotNumber=84;
    const c={x:1,z:2,yawDeg:0};
    const cameraPath={start:{...c,unrelated:'drop'},hold:{...c,x:2},end:{...c,x:3},durationMs:4000,pauseMs:200,easing:'linear'};
    const initial=await stage({shotNumber});
    const saved=await stage({shotNumber,cameraPath});
    expect(saved.status).toBe(200);
    expect(saved.body.changed).toBe(false);
    expect(saved.body.directive).toEqual(initial.body.directive);
    const stored=(await read(shotNumber)).scene.cameraPath;
    expect(stored.start).toEqual({...c,heightM:1.6,pitchDeg:0,lens:'35'});
    expect(stored.end.x).toBe(3);
    expect((await stage({shotNumber,cameraPath:{...cameraPath,pauseMs:4000}})).status).toBe(400);
    expect((await read(shotNumber)).scene.cameraPath).toEqual(stored);
    expect((await stage({shotNumber})).status).toBe(200);
    expect((await read(shotNumber)).scene.cameraPath).toBeUndefined();
  });

  it('persists intentional axis crossing separately from the directive without invalidating the render',async()=>{
    const shotNumber=83;
    const first=await stage({shotNumber});
    expect(first.status).toBe(200);
    const saved=await stage({shotNumber,intentionalCrossing:true});
    expect(saved.body.saved).toBe(true);
    expect(saved.body.changed).toBe(false);
    expect(saved.body.directive).toBe(first.body.directive);
    expect((await read(shotNumber)).scene.intentionalCrossing).toBe(true);
    expect((await stage({shotNumber,intentionalCrossing:'yes'})).status).toBe(400);
    expect((await read(shotNumber)).scene.intentionalCrossing).toBe(true);
    expect((await stage({shotNumber,intentionalCrossing:false})).status).toBe(200);
    expect((await read(shotNumber)).scene.intentionalCrossing).toBeUndefined();
  });

  it('reconnects only the original GLB and repairs owned shot links only on request',async()=>{
    const bytes=freshGlb();
    const {model}=(await upload(bytes,{grade:'fine'})).body;
    const file=path.join(LOCAL_STORAGE_ROOT,contentHashKey(bytes)+'.glb');
    const png=path.join(LOCAL_STORAGE_ROOT,model.thumbnail.split('key=')[1]+'.png');
    const backup=fs.readFileSync(png);
    const request=async(buf?:Buffer,repair=false,expected=revisionState(model))=>recover(new Request('http://t/recover',
      {method:'POST',...multipart({expected,repairLinks:repair?'yes':'no'},buf?{buf,name:'source.glb'}:undefined)} as any),params(model.id));
    const jobs=()=>db.prepare('SELECT COUNT(*) AS n FROM stage_model_jobs').get();
    const before=jobs();
    const a={...placeModel(model,[]),x:1.2,yM:.3,hiddenNodes:[1]},b={...a,x:-1.7};
    expect((await stage({shotNumber:59,props:[a]})).status).toBe(200);
    expect((await stage({shotNumber:60,props:[b]})).status).toBe(200);
    const broken=await read(59);
    broken.scene.props[0].url='/api/serve-file?key='+'d'.repeat(32);
    db.prepare("UPDATE project_assets SET data=? WHERE project_id=? AND type='stage-scene' AND shot_number=59")
      .run(JSON.stringify(broken.scene),PID);
    try{
      fs.unlinkSync(file);fs.unlinkSync(png);
      who='u-other';expect((await request(bytes)).status).toBe(404);
      who='';expect((await request(bytes)).status).toBe(401);
      who='u-1335';
      expect((await request()).status).toBe(409);
      expect((await request(freshGlb())).status).toBe(409);
      expect((await request(bytes,false,'outdated')).status).toBe(409);
      expect(fs.existsSync(file)).toBe(false);
      const saved=await request(bytes);
      expect(saved.status).toBe(200);
      expect(await saved.json()).toMatchObject({repaired:0,reused:false,localOnly:false});
      expect(fs.readFileSync(file).equals(bytes)).toBe(true);
      expect(fs.readFileSync(png).equals(backup)).toBe(true);
      expect((await read(59)).scene.props[0].url).toBe(broken.scene.props[0].url);
      fs.unlinkSync(png);
      const links=await request(undefined,true);
      expect(await links.json()).toMatchObject({repaired:1,reused:true});
      expect((await read(59)).scene.props[0]).toEqual(a);
      expect((await read(60)).scene.props[0]).toEqual(b);
      expect(fs.readFileSync(png).equals(backup)).toBe(true);
      expect(await (await request(bytes,true)).json()).toMatchObject({repaired:0,reused:true});
      expect(jobs()).toEqual(before);
    }finally{fs.writeFileSync(file,bytes);fs.writeFileSync(png,backup)}
  });

  it.each(['stale', 'unreadable'])('withholds per-shot cost for %s placements without hiding the receipt', async (state) => {
    const { model } = (await upload(freshGlb())).body;
    const job = 'cost-' + crypto.randomUUID();
    db.prepare("INSERT INTO stage_model_jobs(id,user_id,request_key,status,category,grade,prompt,model_id,created_at,updated_at) VALUES(?,?,?,'done','prop','fine','test',?,?,?)")
      .run(job, who, job, model.id, now(), now());
    db.prepare("INSERT INTO stage_model_credit_events(job_id,user_id,channel,basis,credits,created_at) VALUES(?,?,'api','reported',12,?)")
      .run(job, who, now());
    const inspect = async () => (await (await health(new Request('http://t/health'), params(model.id))).json()).usage.api;
    const prop = placeModel(model, []);
    for (const shotNumber of [65, 66]) expect((await stage({ shotNumber, props: [prop] })).status).toBe(200);
    const update = db.prepare("UPDATE project_assets SET data=? WHERE project_id=? AND type='stage-scene' AND shot_number=66");
    const valid = (await read(66)).scene;
    const broken = { ...valid, props: [{ ...prop, url: '/api/serve-file?key=' + 'e'.repeat(32) }] };
    try {
      update.run(state === 'stale' ? JSON.stringify(broken) : 'null', PID);
      expect(await inspect()).toMatchObject({ reported: 12, perShot: null });
    } finally {
      update.run(JSON.stringify(valid), PID);
    }
    expect(await inspect()).toMatchObject({ reported: 12, perShot: 6 });
  });

  it('allocates one payment over four visible shots without counting estimates or duplicate placements', async()=>{
    const {model}=(await upload(freshGlb())).body;
    const inspect=async()=> (await (await health(new Request('http://t/health'),params(model.id))).json()).usage;
    const add=(at:string,channel:string,basis:string,credits:number,owner=who)=>{
      const job='cost-'+crypto.randomUUID();
      db.prepare("INSERT INTO stage_model_jobs(id,user_id,request_key,status,category,grade,prompt,model_id,created_at,updated_at) VALUES(?,?,?,'done','prop','white','private',?,?,?)")
        .run(job,owner,job,model.id,at,at);
      db.prepare('INSERT INTO stage_model_credit_events(job_id,user_id,channel,basis,credits,created_at) VALUES(?,?,?,?,?,?)')
        .run(job,owner,channel,basis,credits,at);
    };
    add('2026-01-02','api','estimated',64);
    add('2026-01-04','api','reused',0);
    add('2026-01-03','studio','reported',2);
    add('2026-01-01','api','reported',12);
    add('2025-01-01','api','reported',200,'u-other');
    expect((await inspect()).api.perShot).toBeNull();
    const prop=placeModel(model,[]);
    for(const shotNumber of [61,62,63,64])expect((await stage({shotNumber,props:[prop,placeModel(model,[prop])]})).status).toBe(200);
    expect(await inspect()).toEqual({
      first:{channel:'api',basis:'reported',credits:12},shots:4,
      api:{reported:12,estimated:64,reused:1,perShot:3},
      studio:{reported:2,estimated:null,reused:0,perShot:.5},
    });
    expect((await stage({shotNumber:64,props:[]})).status).toBe(200);
    expect((await inspect()).api).toMatchObject({reported:12,perShot:4});
  });

  it('checks original, thumbnail, receipts and referenced shots separately without exposing origins', async()=>{
    const bytes=freshGlb();
    const {model}=(await upload(bytes)).body;
    const request=()=>health(new Request('http://t/health'),params(model.id));
    const file=path.join(LOCAL_STORAGE_ROOT, contentHashKey(bytes)+'.glb');
    const png=path.join(LOCAL_STORAGE_ROOT, model.thumbnail.split('key=')[1]+'.png');
    const backup=fs.readFileSync(png);
    const original=await request();
    expect(original.headers.get('cache-control')).toContain('no-store');
    expect(await original.json()).toEqual({original:'ready',preview:'ready',jobs:0,recorded:0,usage:expect.objectContaining({first:null,shots:0,api:expect.objectContaining({reported:null,perShot:null})}),references:{shots:0,stale:0,unreadable:0}});
    const p=placeModel(model,[]);
    expect((await stage({shotNumber:58,props:[p,placeModel(model,[p])]})).status).toBe(200);
    const job='receipt-'+crypto.randomUUID();
    db.prepare("INSERT INTO stage_model_jobs(id,user_id,request_key,status,category,grade,prompt,model_id,created_at,updated_at) VALUES(?,?,?,'done','prop','fine','private',?,?,?)")
      .run(job,who,job,model.id,now(),now());
    try{
      fs.unlinkSync(png);
      const before=db.prepare('SELECT total_changes() AS n').get();
      expect(await (await request()).json()).toEqual({original:'ready',preview:'missing',jobs:1,recorded:0,usage:expect.objectContaining({first:null,shots:1}),references:{shots:1,stale:0,unreadable:0}});
      expect(db.prepare('SELECT total_changes() AS n').get()).toEqual(before);
      expect(fs.existsSync(png)).toBe(false);
      db.prepare("INSERT INTO stage_model_credit_events(job_id,user_id,channel,basis,credits,created_at) VALUES(?,?,'api','reported',12,?)").run(job,who,now());
      fs.writeFileSync(png,Buffer.alloc(65));
      fs.unlinkSync(file);
      expect(await (await request()).json()).toMatchObject({original:'missing',preview:'damaged',recorded:1});
      fs.writeFileSync(file,freshGlb());
      fs.writeFileSync(png,backup);
      expect(await (await request()).json()).toMatchObject({original:'damaged',preview:'ready'});
      who='u-other';expect((await request()).status).toBe(404);
      who='';expect((await request()).status).toBe(401);
    }finally{fs.writeFileSync(png,backup);fs.writeFileSync(file,bytes)}
  });

  it('lists parts for the owner and reopens two distinct placements with independent visibility', async () => {
    const bytes = boxGlb(0.57, 0.68, 0.4, {}, { nodes: [
      {name:'车身',children:[1,2]}, {name:'车门',mesh:0}, {name:'车门',mesh:0,translation:[1.3,0,0]},
    ] });
    const { model } = (await upload(bytes,{modelGroup:'轿车'})).body;
    const request = () => partList(new Request('http://t/parts'),params(model.id));
    const res=await request();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({url:model.url,parts:[
      {node:0,name:'车身'}, {node:1,name:'车门'}, {node:2,name:'车门'},
    ]});
    const a = {...placeModel(model, []), hiddenNodes: [2]};
    const b = placeModel(model,[a]);
    expect((await stage({shotNumber:56,props:[a,b]})).status).toBe(200);
    const scene=(await read(56)).scene;
    expect(scene.props[0].hiddenNodes).toEqual([2]);
    expect(scene.props[1].hiddenNodes).toBeUndefined();
    expect((await stage({shotNumber:56,props:[a,b]})).body.changed).toBe(false);
    const restore=await stage({shotNumber:56,props:[{...a,hiddenNodes:undefined},b]});
    expect(restore.status).toBe(200);
    expect(restore.body.changed).toBe(true);
    expect((await read(56)).scene.props[0].hiddenNodes).toBeUndefined();
    who='u-other';
    expect((await request()).status).toBe(404);
    who='';
    expect((await request()).status).toBe(401);
  });

  it('复用前一镜的机位和光线，目标镜头保留自己的道具和演员', async () => {
    const { reuseStageSetup } = await import('@/lib/stage-blocking');
    const source = await stage({ shotNumber: 21, lighting: 'warm', props: [placeModel(BUILTIN_MODELS[0], [])] });
    expect(source.body.directive).toContain('warm amber key light');
    const prev = (await read(21)).scene;
    const next = reuseStageSetup({ actors: [{ id: 'b', x: 1, z: 5 }], camera: { x: 1, z: 1, yawDeg: 10 } }, prev);
    expect(next.camera).toEqual(prev.camera);
    expect(next.lighting).toBe('warm');
    expect(next.props).toBeUndefined();
    expect(next.actors.map(a => a.id)).toEqual(['b']);
    expect((await stage({ shotNumber: 22, lighting: 'unknown' })).status).toBe(400);
  });

  it('保存后读得回来;同一镜存两次只记一次,换一镜再记一次', async () => {
    const m: StageModel = (await upload(freshGlb(), { promptEn: 'stool' })).body.model;
    const p = placeModel(m, []);
    const r = await stage({ shotNumber: 1, props: [p] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.directive).toContain('Set pieces: stool');
    expect((await read(1)).scene.props).toEqual([{ ...p }]);
    await stage({ shotNumber: 1, props: [p] });
    const used = async () => (await listStageModels(who)).find((x) => x.id === m.id)!.usedCount;
    expect(await used()).toBe(1);
    await stage({ shotNumber: 2, props: [p] });
    expect(await used()).toBe(2);
    await stage({ shotNumber: 2, props: [] });
    expect(await used(), '从镜头上移走,数字要跟着减').toBe(1);
    const refs = await REFERENCES(new Request('http://t/x') as any, params(m.id));
    expect(await refs.json()).toEqual({ references: [{ title: 'v13.35', shot: 1 }] });
    who = 'u-other';
    expect((await REFERENCES(new Request('http://t/x') as any, params(m.id))).status).toBe(404);
    who = 'u-1335';
    // 从库里删掉:镜头里照旧,文件也还在
    expect((await DELETE(new Request('http://t/x', { method: 'DELETE' }) as any, params(m.id))).status).toBe(200);
    expect((await read(1)).scene.props[0].url).toBe(m.url);
    expect(await loadStageMesh(m.url)).not.toBeNull();
    expect((await collectStorageReferences()).keys.has(m.url.slice(-32)), '镜头还在用,清理时必须认得').toBe(true);
  });

  it('只摆场景(不进提示词)也算「变了」—— 草图会不同,旧分镜该标待重渲', async () => {
    await stage({ shotNumber: 3 });
    const room = placeModel(BUILTIN_MODELS.find((m) => m.id === 'builtin:room')!, []);
    const a = await stage({ shotNumber: 3, props: [room] });
    expect(a.body.directive).not.toContain('Set pieces');
    expect(a.body.changed).toBe(true);
    expect((await stage({ shotNumber: 3, props: [room] })).body.changed, '原样再存不打扰').toBe(false);
    expect((await stage({ shotNumber: 3, props: [{ ...room, z: room.z + 1 }] })).body.changed).toBe(true);
    const off = await stage({ shotNumber: 3, props: [] });
    expect(off.body.changed).toBe(true);
    expect((await read(3)).scene.props).toBeUndefined();
  });

  it('换了模型的人物挪一点点:提示词那句没变,旧分镜不打成待重渲,但草图要跟上', async () => {
    const { renderStageSketchForShot } = await import('@/lib/stage-sketch-store');
    const standIn = toModelRef(BUILTIN_MODELS.find((m) => m.id === 'builtin:pillar')!);
    const at = (x: number) => [{ id: 'a0', name: '林晚', x, z: 5, standIn }];
    await stage({ shotNumber: 6, actors: at(0) });
    const before = await renderStageSketchForShot(PID, 6);
    const r = await stage({ shotNumber: 6, actors: at(0.25) });
    expect(r.body.changed).toBe(false);
    expect(r.body.sketchRerendered).toBe(true);
    expect(r.body.sketch.url).not.toBe(before!.sketchUrl);
    expect((await stage({ shotNumber: 6, actors: at(0.25) })).body.sketchRerendered, '没动就不重渲').toBe(false);
  });

  it('外链模型地址:400,什么都没存', async () => {
    const r = await stage({ shotNumber: 9, props: [{ ...placeModel(BUILTIN_MODELS[0], []), url: 'https://evil.example/x.glb' }] });
    expect(r.status).toBe(400);
    expect((await read(9)).scene).toBeNull();
  });

  it('模型文件没了:草图照出(画成同尺寸方块),不报错', async () => {
    const { renderStageSketchForShot } = await import('@/lib/stage-sketch-store');
    await stage({ shotNumber: 4, props: [{ ...placeModel(BUILTIN_MODELS[0], []), url: `/api/serve-file?key=${'f'.repeat(32)}` }] });
    const a = await renderStageSketchForShot(PID, 4);
    await stage({ shotNumber: 5 });
    const b = await renderStageSketchForShot(PID, 5);
    expect(a!.sketchUrl).not.toBe(b!.sketchUrl);
    // 文件在的时候画的是真实造型,不是同尺寸的方块
    await stage({ shotNumber: 5, props: [placeModel(BUILTIN_MODELS[0], [])] });
    expect((await renderStageSketchForShot(PID, 5))!.sketchUrl).not.toBe(a!.sketchUrl);
  });
});

describe('先在库里找', () => {
  const make = (over: Partial<StageModel>): StageModel => ({ ...BUILTIN_MODELS[0], id: 'x', builtin: undefined, tags: [], promptEn: '', usedCount: 0, ...over });

  it('按镜头描述推荐:描述里出现的才给,单字不算,自己的排在自带的前面', () => {
    const mine = make({ id: 'mine', name: '红木沙发', tags: ['沙发'] });
    const got = suggestForShot('深夜的客厅,林晚坐在沙发边,身后的书架落满灰尘', [...BUILTIN_MODELS, mine]).map((m) => m.id);
    expect(got[0]).toBe('mine');
    expect(got).toEqual(expect.arrayContaining(['builtin:sofa', 'builtin:bookshelf', 'builtin:room']));
    expect(got).not.toContain('builtin:car');
    // 「专门」「床前明月」里的单字:门、树、窗 不该因为一个字就冒出来
    expect(suggestForShot('他专门赶来,神情建树颇丰', BUILTIN_MODELS)).toEqual([]);
    expect(suggestForShot('', BUILTIN_MODELS)).toEqual([]);
    expect(suggestForShot(undefined, BUILTIN_MODELS)).toEqual([]);
  });

  it('搜索:名字最准,标签、英文名次之;不相干的不出现', () => {
    const ids = (q: string) => rankModels(BUILTIN_MODELS, { q }).map((m) => m.id);
    expect(ids('沙发')[0]).toBe('builtin:sofa');
    expect(ids('餐桌')[0]).toBe('builtin:table');
    expect(ids('car')[0]).toBe('builtin:car');
    expect(ids('宇宙飞船')).toEqual([]);
    expect(modelMatchScore('桌子', { name: '桌子', tags: [], promptEn: '' })).toBe(1);
  });

  it('没有搜索词:自己的在前,用得多的在前;分类与精细度可叠加', () => {
    const a = make({ id: 'a', usedCount: 1, grade: 'fine' }), b = make({ id: 'b', usedCount: 5, grade: 'fine' }), c = make({ id: 'c', category: 'scene', grade: 'fine' });
    expect(rankModels([...BUILTIN_MODELS, a, b, c], {}).slice(0, 3).map((m) => m.id)).toEqual(['b', 'a', 'c']);
    expect(rankModels([...BUILTIN_MODELS, a, b, c], { category: 'prop', grade: 'fine' }).map((m) => m.id)).toEqual(['b', 'a']);
  });

  it('新摆的道具不与已有的重叠,也不摆出片场', () => {
    const placed: ReturnType<typeof placeModel>[] = [];
    for (const key of ['sofa', 'bookshelf', 'cabinet', 'chair']) placed.push(placeModel(BUILTIN_MODELS.find((m) => m.id === `builtin:${key}`)!, placed));
    const spans = placed.map((p) => { const xs = propFootprint(p).map(([x]) => x); return [Math.min(...xs), Math.max(...xs)]; }).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < spans.length; i++) expect(spans[i][0]).toBeGreaterThan(spans[i - 1][1]);
    expect(new Set(placed.map((p) => p.id)).size).toBe(4);
    const wide = BUILTIN_MODELS.find((m) => m.id === 'builtin:sofa')!;
    let many: ReturnType<typeof placeModel>[] = [];
    for (let i = 0; i < 12; i++) many = [...many, placeModel(wide, many)];
    for (const p of many) expect(Math.abs(p.x)).toBeLessThanOrEqual(6);
  });

  it('场景摆上去,机位站在入口里侧(不在墙外看一面墙)', () => {
    for (const m of BUILTIN_MODELS.filter((x) => x.category === 'scene')) {
      const zs = propFootprint(placeModel(m, [])).map(([, z]) => z);
      expect(Math.min(...zs), m.name).toBeCloseTo(-1, 2);
    }
  });

  it('猜实际尺寸:像米就照用,像厘米除以 100,归一化的给常见尺寸', () => {
    expect(guessRealSize({ w: 0.5, h: 1.75, d: 0.3 }, 'character').h).toBeCloseTo(1.75);
    expect(guessRealSize({ w: 50, h: 172, d: 30 }, 'character').h).toBeCloseTo(1.72);
    expect(guessRealSize({ w: 0.4, h: 1, d: 0.2 }, 'character').h).toBeCloseTo(1.7);
    expect(guessRealSize({ w: 1, h: 0.4, d: 0.9 }, 'scene').w).toBeCloseTo(8);
    expect(guessRealSize({ w: 1.2, h: 0.75, d: 0.8 }, 'prop')).toEqual({ w: 1.2, h: 0.75, d: 0.8 });
    expect(guessGrade({ triangles: 300, textures: 0 })).toBe('white');
    expect(guessGrade({ triangles: 300, textures: 2 })).toBe('rough');
    expect(guessGrade({ triangles: 90_000, textures: 0 })).toBe('rough');
    expect(cleanTags('桌子, 书桌、桌子;  餐 桌 ')).toEqual(['桌子', '书桌', '餐 桌']);
  });
});

describe('自带白模清单 = 文件本身', () => {
  it('每一件:尺寸、面数、实心与否都与文件量出来的一致,缩略图在', async () => {
    const { readGlb } = await import('@/lib/glb');
    const { solidFill, SOLID_MIN_FILL } = await import('@/lib/stage-model-render');
    expect(BUILTIN_MODELS.length).toBe(fs.readdirSync('public/stage-models').filter((f) => f.endsWith('.glb')).length);
    for (const m of BUILTIN_MODELS) {
      const r = readGlb(fs.readFileSync(`public${m.url}`));
      if (!r.ok) throw new Error(`${m.id}: ${r.error}`);
      const s = [0, 1, 2].map((i) => r.mesh.max[i] - r.mesh.min[i]);
      expect([m.size.w, m.size.h, m.size.d], m.id).toEqual(s.map((v) => Number(v.toFixed(3))));
      expect(m.triangles, m.id).toBe(r.mesh.triangles);
      expect(m.solid, m.id).toBe(solidFill(r.mesh) >= SOLID_MIN_FILL);
      expect(Math.abs(r.mesh.min[1]), `${m.id} 没有落地`).toBeLessThan(1e-4);
      expect(fs.existsSync(`public${m.thumbnail}`), m.id).toBe(true);
      expect(m.promptEn, '进提示词的必须是英文').toMatch(/^[a-z ]+$/);
      expect(toModelRef(m).white).toBe(true);
    }
  });
});

describe('定时清理不动有人用的文件', () => {
  // 只在临时目录里删。真实存储目录不能碰:测试库是空的,那里的文件会全被当成没人用的
  let dir = '';
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v1335-cleanup-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
  const put = (tag: string) => {
    const key = contentHashKey(Buffer.from(`${tag}-${Math.random()}`)), file = path.join(dir, `${key}.glb`), t = Date.now() / 1000 - 90 * 86400;
    fs.writeFileSync(file, tag); fs.utimesSync(file, t, t);
    return { key, url: `/api/serve-file?key=${key}`, file };
  };

  it('测试里不许对真实存储目录动手', async () => { await expect(cleanup({ maxAgeDays: 30 })).rejects.toThrow(/临时目录/); });

  it('**存在素材库 / 角色库 / 舞台数据里的旧文件全部活下来,没人用的才删**', async () => {
    const inLibrary = put('lib'), inCharacter = put('char'), inStage = put('stage'), orphan = put('orphan'), inAsset = put('asset');
    await createStageModel({ userId: who, category: 'prop', grade: 'white', name: 'x', promptEn: '', tags: [], fileKey: inLibrary.key, thumbnail: '', sizeBytes: 1, triangles: 1, textures: 0, size: { w: 1, h: 1, d: 1 }, yawOffsetDeg: 0, solid: false });
    db.prepare(`INSERT INTO global_assets (id, user_id, type, name, thumbnail, metadata, created_at, updated_at) VALUES (?, ?, 'character', 'x', ?, '{}', ?, ?)`).run(`ga-${inCharacter.key}`, who, inCharacter.url, now(), now());
    const asset = (id: string, data: string, url: string | null) => db.prepare(`INSERT INTO project_assets (id, project_id, type, name, data, media_urls, persistent_url, version, created_at, updated_at) VALUES (?, ?, 'x', 'x', ?, '[]', ?, 1, ?, ?)`).run(id, PID, data, url, now(), now());
    asset(`pa1-${inStage.key}`, JSON.stringify({ props: [{ url: inStage.url }] }), null);
    asset(`pa2-${inAsset.key}`, '{}', inAsset.url);
    const r = await cleanup({ maxAgeDays: 30, dir });
    expect(r).toMatchObject({ removed: 1, skippedReferenced: 4 });
    for (const [name, p] of Object.entries({ inLibrary, inCharacter, inStage, inAsset })) expect(fs.existsSync(p.file), name).toBe(true);
    expect(fs.existsSync(orphan.file), '没人用的仍然要清').toBe(false);
  });

  it('行数多(分页取)也一条不漏', async () => {
    const keys = Array.from({ length: 450 }, (_, i) => contentHashKey(Buffer.from(`page-${i}`)));
    const ins = db.prepare(`INSERT INTO project_assets (id, project_id, type, name, data, media_urls, version, created_at, updated_at) VALUES (?, ?, 'x', 'x', ?, '[]', 1, ?, ?)`);
    db.transaction(() => keys.forEach((k) => ins.run(`pg-${k}-${Math.random()}`, PID, JSON.stringify({ u: k }), now(), now())))();
    const { keys: got } = await collectStorageReferences();
    expect(keys.filter((k) => !got.has(k))).toEqual([]);
  });

  it('PG 部署:读不到引用就整轮不删(本机 SQLite 里的旧引用会让「一个都没被引用」的自检失效)', async () => {
    const old = process.env.DB_DRIVER;
    const orphan = put('pg');
    process.env.DB_DRIVER = 'pg';
    try {
      expect(await cleanup({ maxAgeDays: 30, dir })).toMatchObject({ removed: 0, aborted: expect.stringContaining('pg') });
    } finally { if (old === undefined) delete process.env.DB_DRIVER; else process.env.DB_DRIVER = old; }
    expect(fs.existsSync(orphan.file)).toBe(true);
  });

  it('认引用:编码一次、编码两次、对象存储直链、JSON 里、单独一列的 key', () => {
    const K = 'ab'.repeat(16), refs = (s: string) => { const r = { keys: new Set<string>(), names: new Set<string>() }; extractReferences(s, r); return r; };
    expect(refs(`/api/serve-file?key=${K}`).keys.has(K)).toBe(true);
    expect(refs(encodeURIComponent(`/api/serve-file?key=${K}`)).keys.has(K)).toBe(true);
    expect(refs(encodeURIComponent(encodeURIComponent(`/x?key=${K}`))).keys.has(K)).toBe(true);
    expect(refs(`https://cdn.example/bucket/${K}.mp4`).keys.has(K)).toBe(true);
    expect(refs(JSON.stringify({ a: [{ url: `/api/serve-file?key=${K.toUpperCase()}` }] })).keys.has(K)).toBe(true);
    expect(refs(K).keys.has(K)).toBe(true);
    expect(refs('/api/serve-file?path=%2Fdata%2Fcomposed%2Ffinal-7.mp4&sig=x%').names.has('final-7.mp4'), '末尾有孤立的 %,整串解码会抛').toBe(true);
  });
});

describe('取文件', () => {
  it('模型文件:类型对、可长期缓存;别的文件缓存策略不变', async () => {
    const { GET: serve } = await import('@/app/api/serve-file/route');
    const { NextRequest } = await import('next/server');
    const get = async (key: string) => serve(new NextRequest(`http://t/api/serve-file?key=${key}`));
    const glb = await storagePut(freshGlb(), 'model/gltf-binary', '.glb'), txt = await storagePut(Buffer.from(`t${Math.random()}`), 'image/png', '.png');
    const a = await get(glb.key), b = await get(txt.key);
    expect(a.headers.get('content-type')).toBe('model/gltf-binary');
    expect(a.headers.get('cache-control')).toContain('immutable');
    expect(b.headers.get('cache-control')).toBe('no-cache');
    await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
  });
});

it('filters this account by every requested tag, category and grade', async () => {
  const model = (await upload(freshGlb(), { category: 'prop', tags: '库房，Vintage；灯具' })).body.model;
  const matching = await list('?category=prop&grade=white&tag=vintage&tag=灯具');
  expect(matching.models.map((m: StageModel) => m.id)).toContain(model.id);
  const miss = await list('?category=prop&grade=white&tag=vintage&tag=灯');
  expect(miss.models.map((m: StageModel) => m.id)).not.toContain(model.id);
  expect((await GET(new Request('http://t/api/stage-models?tag=') as any)).status).toBe(400);
});

it('同一账号可显式分组，旧记录不自动归组，重复导入不改组', async () => {
  const bytes = freshGlb();
  const { model } = (await upload(bytes, { modelGroup: ' 城门 ', grade: 'rough' })).body;
  expect(model.modelGroup).toBe('城门');
  expect((await upload(bytes, { modelGroup: '码头' })).body.model.modelGroup).toBe('城门');
  expect((await patch(model.id, { modelGroup: 'x'.repeat(41) })).status).toBe(400);
  expect((await patch(model.id, { modelGroup: '城墙' })).body.model.modelGroup).toBe('城墙');
  expect((await list()).models.find((m: StageModel) => m.id === model.id).modelGroup).toBe('城墙');
  expect((await patch(model.id, { modelGroup: '' })).body.model.modelGroup).toBeUndefined();
});

it('同一模型使用米、厘米和毫米分别标定，服务端重算并保留正面修正', async () => {
  const mark = Math.random() / 100;
  for (const [unit,k] of [['m',1], ['cm',100], ['mm',1000]] as const) {
    const file = boxGlb(1.3*k, 1.8*k, 0.7*k, { translation:[mark, -0.3*k, 0.5*k] });
    const res = await upload(file, {fileUnit:unit, yawOffsetDeg:'90'});
    expect(res.status).toBe(201);
    expect(res.body.model).toMatchObject({size:{w:1.3,h:1.8,d:0.7},yawOffsetDeg:90});
    const reused = await upload(file,{fileUnit:'auto'});
    expect(reused.status).toBe(200);
    expect(reused.body.model.size).toEqual(res.body.model.size);
  }
  expect((await upload(freshGlb(), {fileUnit:'inch'})).status).toBe(400);
  expect((await upload(boxGlb(3,301,1), {fileUnit:'m'})).status).toBe(400);
});

it('Blender 工作副本只允许本人下载，清单无内部地址和账号，旧设置不能静默覆盖', async () => {
  const bytes = freshGlb();
  const base: StageModel = (await upload(bytes,{yawOffsetDeg:'90'})).body.model;
  const get = () => exportBlender(new Request('http://t/x'),params(base.id));
  const result = await get();
  expect(result.headers.get('cache-control')).toContain('no-store');
  const files = unzipSync(new Uint8Array(await result.arrayBuffer()));
  expect(Object.keys(files).sort()).toEqual(['README.md','model.glb','revision.json']);
  expect(Buffer.from(files['model.glb']).equals(bytes)).toBe(true);
  const note = strFromU8(files['revision.json']);
  expect(JSON.parse(note)).toMatchObject({sizeMeters:base.size,triangles:12,yawOffsetDeg:90,origin:'bottom center'});
  expect(note).not.toContain(base.url);
  expect(note).not.toContain(who);
  const revision = {revisionOf:base.id,revisionState:revisionState(base)};
  who = 'u-other';
  expect((await get()).status).toBe(404);
  expect((await upload(freshGlb(),revision)).status).toBe(404);
  who = 'u-1335';
  expect((await patch(base.id,{name:'换名'})).status).toBe(200);
  expect((await upload(freshGlb(),revision)).status).toBe(409);
});

it('未分组原件也能往返，新旧模型独立且可在原位来回切换', async () => {
  const base: StageModel = (await upload(freshGlb(),{grade:'rough',yawOffsetDeg:'90'})).body.model;
  const revision = {revisionOf:base.id,revisionState:revisionState(base)};
  const file = freshGlb();
  const edited: StageModel = (await upload(file,revision)).body.model;
  expect(edited.id).not.toBe(base.id);
  expect(edited.yawOffsetDeg).toBe(90);
  expect((await upload(file,revision)).body.reused).toBe(true);
  const all = await listStageModels(who);
  expect(all.find(m=>m.id===base.id)?.modelGroup).toBeUndefined();
  const original = {...placeModel(base,[]),scale:1.2,x:4,z:8,yawDeg:30};
  const next = switchPropGrade(original,all,edited.id);
  expect(next).toMatchObject({modelId:edited.id,scale:1.2,x:4,z:8,yawDeg:30});
  expect(switchPropGrade(next,all,base.id)).toEqual(original);
});

describe('同机位比较', () => {
  const compare = (l: string, r: string) =>
    compareModels(new Request('http://t/api/stage-models/compare?' + new URLSearchParams({ left: l, right: r })));

  it.each(['missing', 'changed'])('rejects %s originals even with a cached mesh', async (state) => {
    const original = freshGlb();
    const group = { modelGroup: '展品' };
    const a = (await upload(original, group)).body.model;
    const b = (await upload(freshGlb(), group)).body.model;
    expect(await loadStageMesh(a.url)).not.toBeNull();
    const file = path.join(LOCAL_STORAGE_ROOT, contentHashKey(original) + '.glb');
    try {
      if (state === 'missing') fs.unlinkSync(file);
      else fs.writeFileSync(file, freshGlb());
      const result = await compare(a.id, b.id);
      expect(result.status).toBe(409);
      expect(await result.text()).not.toContain('data:image');
    } finally {
      fs.writeFileSync(file, original);
    }
    expect((await compare(a.id, b.id)).status).toBe(200);
  });

  it('uses one physical scale in both directions, without fitting each model independently', async () => {
    const { model } = (await upload(freshGlb(), { modelGroup: '长椅' })).body;
    const mesh = (await loadStageMesh(model.url))!;
    const big = { ...model, size: { w: 2, h: 2, d: 2 } };
    const small = { ...model, size: { w: 1, h: 1, d: 1 } };
    const [a,b] = renderModelPair(small,big,mesh,mesh);
    const [c,d] = renderModelPair(big,small,mesh,mesh);
    expect(a.equals(d)).toBe(true);
    expect(b.equals(c)).toBe(true);
    const sharp = (await import('sharp')).default;
    async function covered(png: Buffer) {
      const { data, info } = await sharp(png).greyscale().raw().toBuffer({resolveWithObject:true});
      expect(info.width).toBe(400);
      return data.filter(x => x !== 248).length;
    }
    const pixels = await covered(a);
    expect(pixels).toBeGreaterThan(1000);
    expect(await covered(b)).toBeGreaterThan(2 * pixels);
  });

  it('rejects unauthenticated, duplicate, unrelated and foreign models', async () => {
    const add = async (modelGroup: string, category = 'prop') =>
      (await upload(freshGlb(), {modelGroup,category})).body.model.id;
    const a = await add('树');
    expect((await compare(a, a)).status).toBe(400);
    expect((await compare(a, '')).status).toBe(400);
    expect((await compare(a, await add('花'))).status).toBe(409);
    expect((await compare(a, await add('树','scene'))).status).toBe(409);
    who='u-other';
    const b=await add('树');
    expect((await compare(a,b)).status).toBe(404);
    who='u-1335';
    expect((await compare(a,b)).status).toBe(404);
    who='';
    expect((await compare(a,b)).status).toBe(401);
  });

  it('reports only linked settlements for this owner, separating API, Studio and reuse without writing', async () => {
    const create = async (grade: string) => (await upload(freshGlb(), { modelGroup: '灯笼', grade })).body.model;
    const a = await create('white'), b = await create('fine');
    const event = (channel: string, basis: string, credits: number, user = who, eventUser = user) => {
      const job = 'compare-' + crypto.randomUUID();
      db.prepare(`INSERT INTO stage_model_jobs
        (id,user_id,request_key,status,category,grade,prompt,model_id,created_at,updated_at)
        VALUES (?,?,?,'done','prop','fine','unpublished-description',?,?,?)`).run(job,user,job,b.id,now(),now());
      db.prepare('INSERT INTO stage_model_credit_events(job_id,user_id,channel,basis,credits,created_at) VALUES(?,?,?,?,?,?)')
        .run(job,eventUser,channel,basis,credits,now());
    };
    event('api','reported',4);
    event('api','reported',6);
    event('studio','estimated',2);
    event('studio','reused',0);
    event('api','reported',100,'u-other');
    event('api','reported',200,who,'u-other');
    const count = () => db.prepare('SELECT total_changes() AS n').get();
    const before = count();
    const res = await compare(a.id,b.id);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const {models} = await res.json();
    expect(models.map((m: StageModel) => m.id)).toEqual([a.id,b.id]);
    expect(models[0].credits).toEqual([]);
    expect(models[1].credits).toEqual([
      {channel:'api',basis:'reported',amount:10},
      {channel:'studio',basis:'estimated',amount:2},
      {channel:'studio',basis:'reused',amount:1},
    ]);
    for(const m of models){
      expect(m.image).toMatch(/^data:image\/png;base64,iVBOR/);
      expect(Object.keys(m).sort()).toEqual(['credits','grade','id','image','name','size','triangles']);
    }
    expect(count()).toEqual(before);
  });
});

describe('按当前用户和内置资产检索',()=>{
  const search=(id:string)=>similarModels(new Request('http://t/similar'),params(id));
  it('recognizes matching flat backdrops without treating a solid prop as flat', async () => {
    const { rankNeighbors } = await import('@/lib/model-neighbors');
    const flat = { ...BUILTIN_MODELS[0], modelGroup: '布景', yawOffsetDeg: 0, size: { w: 2, h: 1, d: 0 } };
    const same = { ...flat, id: 'flat' };
    const thick = { ...flat, id: 'solid', size: { ...flat.size, d: 0.5 } };
    const ranked = rankNeighbors(flat, [thick, same], new Map());
    expect(ranked.find(m => m.id === same.id)?.reasons).toContain('三边尺寸接近');
    expect(ranked.find(m => m.id === thick.id)?.reasons).toContain('尺寸有差异');
  });
  it('explains white model priority and screens both ends for ownership',async()=>{
    const newItem = async (grade:string,category='prop') => (await upload(freshGlb(),{grade,category,tags:'珍珠路标',name:'珍珠路标'})).body.model;
    const source=await newItem('fine'), rough=await newItem('rough'), white=await newItem('white');
    await newItem('white','scene');
    who='u-other';
    const foreign=await newItem('white');
    expect((await search(source.id)).status).toBe(404);
    who='u-1335';
    const response=await search(source.id);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const {matches}=await response.json();
    expect(matches.map((m:{id:string})=>m.id)).toEqual([white.id,rough.id]);
    expect(matches[0].reasons.join(' ')).toContain('共同标签');
    expect(matches[0].reasons).toContain('三边尺寸接近');
    expect(JSON.stringify(matches)).not.toContain(foreign.id);
    expect(Object.keys(matches[0]).sort()).toEqual(['id','reasons']);
    who='';
    expect((await search(source.id)).status).toBe(401);
  });
  it('matches a renamed uploaded copy of a built-in by content even when metadata differs',async()=>{
    const original=BUILTIN_MODELS.find(m=>m.id==='builtin:table')!;
    const file=fs.readFileSync(path.join(process.cwd(),'public',original.url));
    const {model}= (await upload(file,{name:'样品七',grade:'rough'})).body;
    const owned=await (await search(model.id)).json();
    expect(owned.matches[0]).toMatchObject({id:original.id,reasons:expect.arrayContaining(['文件内容相同'])});
    const catalog=await (await search(original.id)).json();
    expect(catalog.matches[0].id).toBe(model.id);
  });
  it('does not present a missing or substituted file as available',async()=>{
    const source=(await upload(freshGlb(),{name:'松林井盖'})).body.model;
    const bytes=freshGlb();
    const hidden=(await upload(bytes,{name:'松林井盖'})).body.model;
    const file=path.join(LOCAL_STORAGE_ROOT,contentHashKey(bytes)+'.glb');
    try{
      for(const replacement of [freshGlb(),null]){
        if(replacement)fs.writeFileSync(file,replacement);
        else fs.unlinkSync(file);
        const result=await (await search(source.id)).json();
        expect(result.omitted).toBeGreaterThan(0);
        expect(result.matches.some((x:{id:string})=>x.id===hidden.id)).toBe(false);
      }
    }finally{fs.writeFileSync(file,bytes)}
  });
});
