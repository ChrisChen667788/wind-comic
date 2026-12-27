import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GET } from '@/app/api/projects/[id]/manifest/route';
import { db } from '@/lib/db';
import { serveFilePathUrl } from '@/lib/serve-file-sign';
import { createAsset, listProjectAssets } from '@/lib/repos/asset-repo';
import { previewManifest, projectManifestFormat } from '@/lib/portable-manifest';
import { ProjectManifestPanel } from '@/components/project/project-manifest-panel';

const session=vi.hoisted(()=>({sub:'manifest-owner'}));
vi.mock('@/app/api/auth/lib',()=>({getUserFromRequest:()=>session.sub?session:null}));
const id='project-private-test';
const access=()=>GET(new Request('http://localhost/api/projects/'+id+'/manifest'),{params:Promise.resolve({id})});
const date='2026-02-01T00:00:00.000Z';
let root:string;
beforeEach(()=>{
  session.sub='manifest-owner';
  root=mkdtempSync(join(tmpdir(),'project-manifest-'));
  db.prepare("INSERT INTO users(id,email,password_hash,name,role,created_at) VALUES(?,?,'x','fixture','member',?)").run(session.sub,'manifest@example.invalid',date);
  db.prepare("INSERT INTO projects(id,user_id,title,status,created_at,updated_at) VALUES(?,?,'Confidential','draft',?,?)").run(id,session.sub,date,date);
});
afterEach(()=>{
  cleanup();vi.unstubAllGlobals();
  db.prepare('DELETE FROM project_assets WHERE project_id=?').run(id);
  db.prepare('DELETE FROM projects WHERE id=?').run(id);
  db.prepare("DELETE FROM users WHERE id='manifest-owner'").run();
  rmSync(root,{force:true,recursive:true});
});

it('previews an existing project twice without changing it, leaking private data or fetching remote URLs',async()=>{
  const path=join(root,'frame.png');
  writeFileSync(path,'frame data');
  const old=await createAsset({projectId:id,type:'storyboard',name:'old',shotNumber:3,mediaUrls:['https://old.invalid/old.png']});
  db.prepare('UPDATE project_assets SET created_at=? WHERE id=?').run(date,old.id);
  await createAsset({projectId:id,type:'storyboard',name:'private name',shotNumber:3,mediaUrls:['https://old.invalid/media?signature=private'],persistentUrl:serveFilePathUrl(path),data:{prompt:'private prompt'}});
  await createAsset({projectId:id,type:'video',name:'remote',shotNumber:3,mediaUrls:['https://example.invalid/sample.mp4']});
  await createAsset({projectId:id,type:'audio',name:'empty',mediaUrls:[]});
  const before=await listProjectAssets(id);
  const net=vi.fn();
  vi.stubGlobal('fetch',net);
  const first=await access();
  expect(first.status).toBe(200);
  expect(first.headers.get('cache-control')).toContain('no-store');
  const raw=await first.text();
  expect(await (await access()).text()).toBe(raw);
  expect(await listProjectAssets(id)).toEqual(before);
  expect(raw).not.toMatch(/private|example|http|serve-file|Confidential|frame data|prompt|signature/);
  expect(net).not.toHaveBeenCalled();
  expect(raw).toContain(createHash('sha256').update('frame data').digest('hex'));
  expect(previewManifest(JSON.parse(raw))).toMatchObject({status:'supported',assets:3,files:3,counts:{ready:1,unavailable:1,external:1}});
});

it('reports missing per-shot dialogue audio as a missing file for the correct shot', async () => {
  await createAsset({ projectId:id, type:'shot-audio', shotNumber:7, name:'voice', mediaUrls:[] });
  const manifest=await (await access()).json();
  expect(manifest.assets[0]).toMatchObject({ kind:'shot-audio', shot:7, files:[{state:'unavailable'}] });
  expect(previewManifest(manifest)).toMatchObject({status:'supported', counts:{unavailable:1}});
});

it('does not certify the old open file if an editor replaces its path while hashing',async()=>{
  const { open, rename } = await import('node:fs/promises');
  const path=join(root,'clip.mp4');
  const change=join(root,'replacement.mp4');
  writeFileSync(path,'take A');
  writeFileSync(change,'take B');
  const handle=await open(path);
  const prototype=Object.getPrototypeOf(handle);
  await handle.close();
  await createAsset({projectId:id,type:'video',name:'clip',shotNumber:1,mediaUrls:[serveFilePathUrl(path)]});
  // Swap after the descriptor is open but before the reader receives the first bytes.
  const original=prototype.createReadStream;
  const stream=vi.spyOn(prototype,'createReadStream').mockImplementationOnce(function(this: unknown,...args: unknown[]){
    const input=original.apply(this,args);
    return (async function*(){
      await rename(change,path);
      yield* input;
    })();
  });
  try {
    const first=await (await access()).json();
    expect(stream).toHaveBeenCalledOnce();
    expect(first.assets[0].files).toEqual([{state:'unavailable'}]);
  }finally{stream.mockRestore()}
  const next=await (await access()).json();
  expect(next.assets[0].files[0].sha256).toBe(createHash('sha256').update('take B').digest('hex'));
});

it('prioritizes missing dialogue, shows the attachment number and clears stale findings on a new file',async()=>{
 const net=vi.fn();vi.stubGlobal('fetch',net);
 const {container}=render(<ProjectManifestPanel projectId={id}/>);
 fireEvent.click(screen.getByText('项目交接清单'));
 const read=(value:unknown)=>fireEvent.change(container.querySelector('input[type=file]')!,{target:{files:[new File([JSON.stringify(value)],'private.json')]}});
 read({...valid,assets:[
   {asset:'a'.repeat(64),kind:'video',shot:2,files:Array(6).fill({state:'external'})},
   {asset:'b'.repeat(64),kind:'shot-audio',shot:9,files:[{state:'unavailable'}]},
 ]});
 fireEvent.click(await screen.findByText('待核对的引用（7）'));
 expect(screen.getAllByRole('listitem')[0].textContent).toContain('镜 9 · 逐镜配音 · 文件 1');
 expect(screen.getAllByRole('listitem')).toHaveLength(5);
 fireEvent.click(screen.getByText('下一页'));
 expect(screen.getAllByRole('listitem')).toHaveLength(2);
 expect(screen.getByText('镜 2 · 视频 · 文件 6')).toBeTruthy();
 expect(container.textContent).not.toMatch(/private|aaaaa/);
 read({...valid,version:999});
 await screen.findByText(/格式版本暂不支持/);
 expect(screen.queryByText(/待核对的引用/)).toBeNull();
 expect(net).not.toHaveBeenCalled();
});

it('refuses unsigned local paths and files that no longer exist',async()=>{
  const path=join(root,'private.png');
  writeFileSync(path,'sensitive');
  await createAsset({projectId:id,type:'video',name:'bad',mediaUrls:[
    '/api/serve-file?path='+encodeURIComponent(path), serveFilePathUrl(path+'.gone'), 'file://'+path,
  ]});
  const response=await access();
  expect(previewManifest(await response.json())).toMatchObject({counts:{ready:0,unavailable:2,invalid:1}});
});
it.each([['',401],['other-account',403]] as const)('denies access by %s',async(sub,status)=>{
  session.sub=sub;
  expect((await access()).status).toBe(status);
});

const valid={format:projectManifestFormat,version:1,assets:[]};
it.each([null,{}, {...valid,path:'private'}, {...valid,assets:[{kind:'script'}]}, {...valid,assets:Array(10001).fill({})}])('rejects invalid structure %#',input=>{
  expect(previewManifest(input).status).toBe('invalid');
});
it('rejects repeated entries and unexpected fields',()=>{
  const item={asset:'b'.repeat(64),kind:'video',shot:1,files:[{state:'ready',sha256:'a'.repeat(64),bytes:1}]};
  expect(previewManifest({...valid,assets:[item,item]}).status).toBe('invalid');
  expect(previewManifest({...valid,assets:[{...item,files:[{state:'external',url:'private'}]}]}).status).toBe('invalid');
});
it('checks future formats locally and never uploads or rewrites them',async()=>{
  const network=vi.fn();vi.stubGlobal('fetch',network);
  const raw=JSON.stringify({...valid,version:30,assets:['keep me']});
  const original=new File([raw],'future.json');
  const {container}=render(<ProjectManifestPanel projectId={id}/>);
  fireEvent.click(screen.getByText('项目交接清单'));
  fireEvent.change(container.querySelector('input')!,{target:{files:[original]}});
  await screen.findByText(/此格式版本暂不支持/);
  expect(await original.text()).toBe(raw);
  expect(screen.queryByText(/下载 JSON/)).toBeNull();
  expect(network).not.toHaveBeenCalled();
});

it('keeps project identity stable while a missing source is restored and the content changes',async()=>{
  const path=join(root,'restore.mp4');
  await createAsset({projectId:id,type:'video',name:'take',mediaUrls:[serveFilePathUrl(path)]});
  const missing=await (await access()).json();
  expect(missing.assets[0].files).toEqual([{state:'unavailable'}]);
  writeFileSync(path,'take A');
  const first=await (await access()).json();
  writeFileSync(path,'take B');
  const second=await (await access()).json();
  expect(first.assets[0].asset).toBe(missing.assets[0].asset);
  expect(second.assets[0].asset).toBe(first.assets[0].asset);
  expect(second.assets[0].files[0].sha256).not.toEqual(first.assets[0].files[0].sha256);
});
it('does not process another project or continue a cancelled read',async()=>{
  const {buildProjectInventory}=await import('@/lib/project-inventory');
  await createAsset({projectId:id,type:'video',name:'take',mediaUrls:['https://example.invalid']});
  const input=await listProjectAssets(id);
  expect((await buildProjectInventory('someone-else',input)).assets).toEqual([]);
  const controller=new AbortController();
  controller.abort();
  await expect(buildProjectInventory(id,input,controller.signal)).rejects.toThrow();
});

it('v2 follows the primary timeline and caption overrides, v1 remains the default wire format',async()=>{
  const {applyTrackEdits}=await import('@/lib/timeline-tracks');
  const {compareManifests}=await import('@/lib/manifest-diff');
  const project=async(v='2')=>GET(new Request('http://localhost/api/projects/'+id+'/manifest',{headers:{'X-Wind-Manifest-Version':v}}),{params:Promise.resolve({id})});
  const snapshot=async()=> (await project()).json();
  await createAsset({projectId:id,type:'script',name:'剧本',data:{shots:[{shotNumber:1,duration:5,dialogue:'private line'}]}});
  await createAsset({projectId:id,type:'script',name:'script-en',data:{shots:[{shotNumber:1,duration:5,dialogue:'other text'}]}});
  expect((await (await access()).json()).version).toBe(1);
  expect((await project('3')).status).toBe(400);
  const a=await snapshot();
  expect(a.version).toBe(2);
  expect(a.captions.count).toBe(1);
  expect(await snapshot()).toEqual(a);
  const edit={trackType:'subtitle' as const,segmentKey:'subtitle-shot-1'};
  await applyTrackEdits(id,[{...edit,customText:'new private line'}]);
  const b=await snapshot();
  expect(compareManifests(a,b)).toMatchObject({counts:{changed:0},captions:{textChanged:true,timingChanged:false}});
  await applyTrackEdits(id,[{...edit,startOffsetSec:0.35,muted:true}]);
  const c=await snapshot();
  expect(compareManifests(b,c)).toMatchObject({counts:{changed:0},captions:{textChanged:false,timingChanged:true}});
  expect(JSON.stringify([a,b,c])).not.toMatch(/private|other text|subtitle-shot|script-en|manifest-owner/);
  session.sub='outside';
  expect((await project()).status).toBe(403);
});
it('unreadable scripts do not masquerade as confirmed empty subtitles',async()=>{
  await createAsset({projectId:id,type:'script',name:'剧本',data:{invalid:true}});
  const response=await GET(new Request('http://localhost',{headers:{'X-Wind-Manifest-Version':'2'}}),{params:Promise.resolve({id})});
  expect(await response.json()).toMatchObject({version:2,captions:null});
});
