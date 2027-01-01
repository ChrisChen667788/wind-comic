import { describe, it, expect, vi, beforeAll } from 'vitest';
import { db, now } from '@/lib/db';
import { createAsset, getLatestStoryboard, getAsset } from '@/lib/repos/asset-repo';
import { POST } from '@/app/api/projects/[id]/candidates/pick/route';

const auth = vi.hoisted(()=>({user:'contact-owner',persist:vi.fn(async (url:string)=>({url:'stored-'+url}))}));
vi.mock('@/app/api/auth/lib',()=>({ getUserFromRequest:()=>auth.user ? {sub:auth.user} : null }));
vi.mock('@/lib/asset-storage',async original=>({...await original<typeof import('@/lib/asset-storage')>(),persistAsset:auth.persist}));
const pid = 'contact-' + Date.now();
const shotNumber=3;
const ctx = {params:Promise.resolve({id:pid})};
const post = (input:unknown)=>POST(new Request('http://localhost/pick',{method:'POST',body:JSON.stringify(input)}) as any,ctx);
const pick = (setId:string)=>post({shotNumber,pickedId:'first',setId,imageUrl:'forged'});
const undo = (undoReceipt:string)=>post({shotNumber,undoReceipt});
let a:string, b:string, prior:string;
beforeAll(async()=>{
  db.prepare("INSERT INTO users (id,email,password_hash,name,role,created_at) VALUES (?,?,'x','a','user',?)")
    .run(auth.user,pid+'@example.invalid',now());
  db.prepare("INSERT INTO projects (id,user_id,title,status,created_at,updated_at) VALUES (?,?,'contact','draft',?,?)")
    .run(pid,auth.user,now(),now());
  const batch = (img:string)=>createAsset({projectId:pid,type:'candidate_set',name:img,shotNumber,
    data:{candidates:[{id:'first',variantLabel:'close',imageUrl:img,prompt:'rain'}]}});
  a=(await batch('A')).id;
  b=(await batch('B')).id;
  prior=(await createAsset({projectId:pid,type:'storyboard',name:'before',shotNumber,mediaUrls:['old'],
    persistentUrl:'old-persisted',data:{description:'original',duration:7}})).id;
});

describe('adopt an exact candidate and undo just that write',()=>{
  it('does not persist unowned, missing, malformed or cross-shot requests',async()=>{
    const owner = auth.user;
    try {
      auth.user='';
      expect((await pick(a)).status).toBe(401);
      auth.user='other';
      expect((await pick(a)).status).toBe(403);
      expect((await undo('other')).status).toBe(403);
    } finally { auth.user=owner; }
    expect((await pick(prior)).status).toBe(404);
    expect((await pick('missing')).status).toBe(404);
    expect((await post({shotNumber:4,pickedId:'first',setId:a})).status).toBe(404);
    expect((await post(null)).status).toBe(400);
    expect((await post({shotNumber:3.1,pickedId:'first'})).status).toBe(400);
    expect((await post({shotNumber,pickedId:'missing',setId:b})).status).toBe(400);
    expect((await post({shotNumber,pickedId:'first',undoReceipt:'ambiguous'})).status).toBe(400);
    expect(auth.persist).not.toHaveBeenCalled();
  });
  it('honors the batch seen on screen even when a newer set contains the same tile id',async()=>{
    const result=await (await pick(a)).json();
    expect(result).toMatchObject({ok:true,imageUrl:'stored-A'});
    const current=await getLatestStoryboard(pid,shotNumber);
    expect(current?.id).toBe(result.receipt);
    expect(JSON.parse(current!.data)).toMatchObject({duration:7,candidateSetId:a});
    expect(await (await undo(result.receipt)).json()).toMatchObject({undone:true,imageUrl:'old-persisted'});
    expect((await getLatestStoryboard(pid,shotNumber))?.id).toBe(prior);
    expect((await undo(result.receipt)).status).toBe(409);
    expect(await getAsset(a)).not.toBeNull();
  });
  it('rejects stale receipts after another selection or subsequent edits',async()=>{
    const first=await (await pick(a)).json();
    await new Promise(resolve=>setTimeout(resolve,5));
    const second=await (await pick(b)).json();
    expect(second.imageUrl).toBe('stored-B');
    expect((await undo(first.receipt)).status).toBe(409);
    expect((await undo(second.receipt)).status).toBe(200);
    db.prepare('UPDATE project_assets SET version=2 WHERE id=?').run(first.receipt);
    expect((await undo(first.receipt)).status).toBe(409);
    expect((await getLatestStoryboard(pid,shotNumber))?.id).toBe(first.receipt);
  });
  it('rolls the entire undo back if the former row has disappeared', async()=>{
    const shotNumber=9;
    const set=await createAsset({projectId:pid,type:'candidate_set',shotNumber,name:'set',data:{candidates:[{id:'one',imageUrl:'X'}]}});
    const orig=await createAsset({projectId:pid,type:'storyboard',shotNumber,name:'old',mediaUrls:['old']});
    await new Promise(resolve=>setTimeout(resolve,5));
    const {receipt}=await (await post({shotNumber,pickedId:'one',setId:set.id})).json();
    expect(receipt).toBeTruthy();
    db.prepare('DELETE FROM project_assets WHERE id=?').run(orig.id);
    expect((await post({shotNumber,undoReceipt:receipt})).status).toBe(409);
    expect((await getLatestStoryboard(pid,shotNumber))?.id).toBe(receipt);
  });
});

it('rejects a stale generation before persisting the image, including an originally empty shot', async () => {
  const shotNumber = 14;
  const set = await createAsset({ projectId: pid, type: 'candidate_set', shotNumber, name: 'empty',
    data: { storyboardBaseline: null, candidates: [{ id: 'a', imageUrl: 'img' }] } });
  const latest = await createAsset({ projectId: pid, type: 'storyboard', shotNumber, name: 'other edit', mediaUrls: ['latest'] });
  const calls = auth.persist.mock.calls.length;
  expect((await post({ shotNumber, pickedId: 'a', setId: set.id })).status).toBe(409);
  expect(auth.persist).toHaveBeenCalledTimes(calls);
  expect((await getLatestStoryboard(pid, shotNumber))?.id).toBe(latest.id);
});

it('protects an in-place edit during storage, even on a legacy candidate batch', async () => {
  const shotNumber = 15;
  const set = await createAsset({ projectId: pid, type: 'candidate_set', shotNumber, name: 'legacy',
    data: { candidates: [{ id: 'a', imageUrl: 'img' }] } });
  const latest = await createAsset({ projectId: pid, type: 'storyboard', shotNumber, name: 'original', mediaUrls: ['old'] });
  auth.persist.mockImplementationOnce(async () => {
    db.prepare('UPDATE project_assets SET media_urls=? WHERE id=?').run('["replacement"]', latest.id);
    return { url: 'stored' };
  });
  expect((await post({ shotNumber, pickedId: 'a', setId: set.id })).status).toBe(409);
  expect((await getLatestStoryboard(pid, shotNumber))?.media_urls).toBe('["replacement"]');
});


describe('concurrent candidate decisions',()=>{
  it('preserves the first proposal, limits override to production and rejects stale picks',async()=>{
    const {GET,PATCH}=await import('@/app/api/projects/[id]/candidates/review/route');
    const owner=auth.user;
    const project=pid+'-review', params=Promise.resolve({id:project});
    db.prepare("INSERT INTO projects (id,user_id,title,status,created_at,updated_at) VALUES (?,?,'review','draft',?,?)")
      .run(project,owner,now(),now());
    for(const role of ['editor','editor2','commenter','viewer']){
      db.prepare("INSERT INTO users (id,email,password_hash,name,role,created_at) VALUES (?,?,'x','a','user',?)")
        .run(project+role,project+role+'@example.invalid',now());
      db.prepare('INSERT INTO project_collaborators(id,project_id,user_id,role,joined_at) VALUES(?,?,?,?,?)')
        .run(project+role,project,project+role,role==='editor2'?'editor':role,now());
    }
    const row=await createAsset({projectId:project,type:'candidate_set',name:'choice',shotNumber,
      data:{referenceTrace:'private',candidates:['left','right'].map(id=>({id,variantLabel:id,prompt:'private',imageUrl:id}))}});
    const read=(suffix='')=>GET(new Request('http://localhost/review?shot=3'+suffix),{params});
    const propose=(pickedId:string,revision:string)=>PATCH(new Request('http://localhost/review',{method:'PATCH',
      body:JSON.stringify({shot:3,pickedId,revision,setId:row.id})}),{params});
    const use=(pickedId:string,revision:string)=>POST(new Request('http://localhost/pick',{method:'POST',
      body:JSON.stringify({shotNumber,pickedId,revision,setId:row.id})}) as any,{params});
    try{
      for(const user of [project+'viewer',project+'commenter','unrelated']){
        auth.user=user;
        expect((await read()).ok).toBe(false);
        expect((await propose('left','bad')).ok).toBe(false);
      }
      auth.user=project+'editor';
      expect((await read('&setId='+a)).status).toBe(404);
      const initial=await (await read()).json();
      expect(initial).toMatchObject({setId:row.id,owner:false,proposed:null,current:null});
      expect(JSON.stringify(initial)).not.toContain('private');
      expect((await propose('other',initial.revision)).status).toBe(400);
      const first=propose('left',initial.revision);
      auth.user=project+'editor2';
      const results=await Promise.all([first,propose('right',initial.revision)]);
      expect(results.map(r=>r.status).sort()).toEqual([200,409]);
      const fresh=await (await read()).json();
      const losing=fresh.proposed==='left'?'right':'left';
      expect((await propose(losing,fresh.revision)).status).toBe(409);
      expect((await use(losing,fresh.revision)).status).toBe(403);
      expect(await getLatestStoryboard(project,3)).toBeNull();
      auth.user=owner;
      expect((await use(losing,initial.revision)).status).toBe(409);
      expect((await POST(new Request('http://localhost/pick',{method:'POST',
        body:JSON.stringify({shotNumber,pickedId:losing,setId:row.id})}) as any,{params})).status).toBe(409);
      const race=await Promise.all([use('left',fresh.revision),use('right',fresh.revision)]);
      expect(race.map(r=>r.status).sort()).toEqual([200,409]);
      const win=await race.find(r=>r.ok)!.json();
      expect((await getLatestStoryboard(project,3))?.id).toBe(win.receipt);
      expect((await propose(losing,fresh.revision)).status).toBe(409);
      const reverse=await POST(new Request('http://localhost/pick',{method:'POST',body:JSON.stringify({shotNumber,undoReceipt:win.receipt})}) as any,{params});
      expect(reverse.ok).toBe(true);
      expect(await getLatestStoryboard(project,3)).toBeNull();
    }finally{auth.user=owner}
  });
});
