import { expect,it,vi } from 'vitest';
import { buildGrid,gridGeometry,gridPanels,moveCut,parseGrid } from '@/lib/comic-grid';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { NextRequest } from 'next/server';

const storage=vi.hoisted(()=>({dir:'',file:'',user:true}));
vi.mock('@/lib/auth-guard',()=>({requireUser:()=>storage.user?{ok:true}:{ok:false,status:401}}));
vi.mock('@/lib/asset-storage',()=>({persistAsset:async()=>({absPath:storage.file,key:'fixture'})}));
vi.mock('@/lib/storage',()=>({get LOCAL_STORAGE_ROOT(){return storage.dir;}}));
vi.mock('@/lib/serve-file-sign',()=>({serveFilePathUrl:(s:string)=>path.basename(s)}));

it('keeps physical cell identity across direction changes, boundary edits and reopening',()=>{
  const g=buildGrid(101,33,2,3)!;
  g.bubbles[0]=['甲','乙','丙'];
  const changed=moveCut(moveCut(g,0,12),0,28,0);
  expect(changed.xs[1]).toEqual(g.xs[1]);
  expect(gridPanels(changed).reduce((n,p)=>n+p.w*p.h,0)).toBe(101*33);
  const saved=parseGrid(JSON.parse(JSON.stringify({...changed,rtl:true})),101,33)!;
  expect(gridPanels(saved).map(p=>saved.bubbles[p.row][p.col])).toEqual(['丙','乙','甲','','','']);
  expect(gridPanels({...saved,rtl:false})).toEqual(gridPanels(changed));
  expect(JSON.stringify(gridGeometry(saved))).not.toContain('甲');
  expect(moveCut(changed,0,0,0)).toBe(changed);
  expect(moveCut(changed,0,80,0)).toBe(changed);
  expect(moveCut(changed,0,33)).toBe(changed);
});
it('rejects invalid, oversized or mismatched saved grids and discards foreign fields',()=>{
  const g=buildGrid(10,12,1,3)!;
  expect(buildGrid(10,12,6,6)).toBeUndefined();
  expect(buildGrid(1,12,1,2)).toBeUndefined();
  expect(buildGrid(10,12,5,6)).toBeTruthy();
  for(const patch of [{w:4},{version:2},{rtl:1},{ys:[1]},{xs:[[1,1]]},{xs:[[1,10]]},{xs:[[0.5,4]]},
    {xs:[]},{bubbles:[['xx']]},{bubbles:[['','','x'.repeat(2001)]]}])
    expect(parseGrid({...g,...patch},10,12)).toBeUndefined();
  expect(parseGrid({...g,privateUrl:'ignored'},10,12)).toEqual(g);
});
it('actually cuts the chosen pixels in reading order without overwriting previous crops',async()=>{
  storage.dir=fs.mkdtempSync(path.join(os.tmpdir(),'comic-pixel-'));
  try{
    storage.file=path.join(storage.dir,'input.png');
    const raw=Buffer.alloc(40*20*3);
    for(let i=0;i<800;i++)raw[3*i+(i%40<13?0:1)]=255;
    await sharp(raw,{raw:{width:40,height:20,channels:3}}).png().toFile(storage.file);
    const {POST}=await import('@/app/api/comic/crop/route');
    const request=(grid:unknown)=>POST(new NextRequest('http://localhost/comic/crop',{method:'POST',body:JSON.stringify({imageUrl:'data:fixture',grid})}));
    const g=moveCut(buildGrid(40,20,1,2)!,0,13,0);
    storage.user=false;
    expect((await request(g)).status).toBe(401);
    storage.user=true;
    expect((await request({...g,w:50})).status).toBe(400);
    const ltr=await (await request(gridGeometry(g))).json();
    const rtl=await (await request({...gridGeometry(g),rtl:true})).json();
    expect(ltr.panels.map((c:{w:number})=>c.w)).toEqual([13,27]);
    expect(rtl.panels.map((c:{w:number})=>c.w)).toEqual([27,13]);
    expect(ltr.panels[0].url).not.toBe(rtl.panels[0].url);
    for(const [c,channel] of [[ltr.panels[0],0],[rtl.panels[0],1]] as const) {
      const pixels=await sharp(path.join(storage.dir,c.url)).raw().toBuffer();
      for(let i=0;i<pixels.length;i+=3)if(pixels[i+channel]!==255)throw Error('wrong panel boundary');
    }
    storage.file=path.join(storage.dir,'turned.jpg');
    await sharp(raw,{raw:{width:40,height:20,channels:3}}).jpeg().withMetadata({orientation:6}).toFile(storage.file);
    const rotated=await (await request(buildGrid(20,40,2,1))).json();
    const meta=await sharp(path.join(storage.dir,rotated.panels[0].url)).metadata();
    expect([meta.width,meta.height]).toEqual([20,20]);
    const rgb=await sharp(path.join(storage.dir,rotated.panels[1].url)).raw().toBuffer();
    expect(rgb[1]).toBeGreaterThan(230);
  }finally{storage.user=true;fs.rmSync(storage.dir,{recursive:true,force:true});}
});
