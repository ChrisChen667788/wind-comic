import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { auditReleaseVideos, parseMediaPointer, verifyVideo } from '../scripts/lib/release-media.mjs';

const clip = Buffer.from('00000010667479706d70343200000000000000086d646174', 'hex');
const sha256 = createHash('sha256').update(clip).digest('hex');
const pointer = 'version https://git-lfs.github.com/spec/v1\noid sha256:' + sha256 + '\nsize ' + clip.length + '\n';
const expected = {size:clip.length,sha256};
let dir: string;
beforeEach(()=>{dir = mkdtempSync(join(tmpdir(),'media-audit-'));});
afterEach(()=>rmSync(dir,{recursive:true,force:true}));

it('accepts valid LFS metadata only, with a safe nonzero size',()=>{
  expect(parseMediaPointer(pointer)).toEqual(expected);
  for(const s of [pointer.replace('github.com','githubXcom'),pointer+'extra',pointer.replace(sha256,'none'),pointer.replace('size 24','size 0'),pointer.replace('size 24','size 9007199254740992')]) {
    expect(()=>parseMediaPointer(s)).toThrow('invalid-lfs-pointer');
  }
});
it.each([
  [Buffer.alloc(0),'empty'],[Buffer.from('  <!doctype html>oops'),'html-response'],
  [Buffer.from('\ufeff<html>login'),'html-response'],
  [clip.subarray(0, 8),'invalid-mp4-header'],
  [clip.subarray(0, 16),'invalid-mp4-header'],
  [Buffer.from('00000040667479706d70343200000000000000086d646174','hex'),'invalid-mp4-header'],
  [Buffer.from(pointer),'unresolved-lfs'],[Buffer.alloc(32),'invalid-mp4-header'],
  [Buffer.concat([clip,clip]),'size-mismatch'],[Buffer.from([...clip.slice(0,-1),1]),'digest-mismatch'],
] as const)('rejects unusable media %#',async (input,reason)=>{
  writeFileSync(join(dir,'clip.mp4'), input);
  await expect(verifyVideo(dir,'clip.mp4',expected)).rejects.toThrow(reason);
});
it('rejects missing files and links even when the target digest matches',async()=>{
  writeFileSync(join(dir,'test.mp4'),clip);
  symlinkSync(join(dir,'test.mp4'),join(dir,'link.mp4'));
  for(const name of ['link.mp4','missing.mp4','../other.mp4']) {
    await expect(verifyVideo(dir,name,expected)).rejects.toThrow();
  }
});
it('reports every failure alongside verified media from the exact commit',async()=>{
  const git=(...args:string[])=>execFileSync('git',['-C',dir,...args],{encoding:'utf8'}).trim();
  git('init','--quiet');
  writeFileSync(join(dir,'.gitattributes'),'*.mp4 -text -filter\n');
  for (const name of ['片 子.mp4','pointer.mp4','empty.MP4','broken.mp4']) writeFileSync(join(dir,name),pointer);
  git('add','.');
  git('-c','user.name=test','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','-c','core.hooksPath=/dev/null','commit','-qm','fixtures');
  writeFileSync(join(dir,'片 子.mp4'),clip);
  writeFileSync(join(dir,'empty.MP4'),'');
  writeFileSync(join(dir,'broken.mp4'),Buffer.alloc(clip.length));
  const commit = git('rev-parse','HEAD');
  mkdirSync(join(dir,'nested'));
  await expect(auditReleaseVideos(commit,join(dir,'nested'))).rejects.toThrow('根目录');
  expect(await auditReleaseVideos(commit,dir)).toEqual({
    scope:'local-mp4',count:4,verified:[{name:'片 子.mp4',...expected}],
    failures:[
      {name:'broken.mp4',reason:'invalid-mp4-header'},
      {name:'empty.MP4',reason:'empty'},
      {name:'pointer.mp4',reason:'unresolved-lfs'},
    ],
  });
});
