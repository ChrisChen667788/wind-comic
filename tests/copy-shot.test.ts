import { it,expect } from 'vitest';
import {planShotCopy} from '@/lib/copy-shot';
const one={shotNumber:8,cameraAngle:'俯视',lens:'35mm',characters:['小明'],dialogue:'等一下',globalLighting:'正午',stylePrompt:'水彩',shotId:'one',imageUrl:'secret',action:'推门'};
const two={shotNumber:2,characters:['甲','乙'],screenPair:{left:'甲',right:'乙'},duration:4,action:'关窗',scriptSource:{scene:5},shotId:'two'};
const shots=[one,two];
it('copies only chosen fields and resets stale visual bindings on cast changes',()=>{
  const p=planShotCopy(shots,0,1,['camera','cast','style','dialogue'])!;
  expect(p.next).toEqual({shotNumber:2,cameraAngle:'俯视',lens:'35mm',characters:['小明'],dialogue:'等一下',
    globalLighting:'正午',stylePrompt:'水彩',duration:4,action:'关窗',scriptSource:{scene:5,edited:true},shotId:'two'});
  expect(p.warnings.join(' ')).toContain('取消');
  expect(two.screenPair.left).toBe('甲');
  expect(p.next.characters).not.toBe(one.characters);
  expect(planShotCopy(shots,0,1,['dialogue'])?.next).toEqual({...two,dialogue:'等一下',scriptSource:{scene:5,edited:true}});
});
it('leaves blank or unsupported source values out, including embedded references',()=>{
  const p=planShotCopy([{...one,dialogue:'',lens:null,stylePrompt:'https://example.invalid'},two],0,1,['dialogue','camera','style'])!;
  expect(p.next).toEqual({...two,cameraAngle:'俯视',globalLighting:'正午'});
  expect(p.warnings.length).toBeGreaterThan(0);
});
it('rejects missing rows, duplicate groups, unrecognized fields and invalid identities',()=>{
  for (const bad of [[],['cast','cast'],['__proto__'],['action'],'dialogue'])expect(planShotCopy(shots,0,1,bad)).toBeUndefined();
  expect(planShotCopy(shots,0,0,['cast'])).toBeUndefined();
  expect(planShotCopy(shots,2,1,['cast'])).toBeUndefined();
  expect(planShotCopy([one,one],0,1,['cast'])).toBeUndefined();
});

it('refuses ambiguous source and destination shot numbers even when their array indices differ',()=>{
  const copy = { ...one, shotId: 'another' };
  expect(planShotCopy([...shots, copy],0,1,['dialogue'])).toBeUndefined();
  expect(planShotCopy([...shots, {...two,shotId:'duplicate'}],0,1,['dialogue'])).toBeUndefined();
  expect(planShotCopy([...shots, {...copy,shotNumber:9}],0,1,['dialogue'])?.next.dialogue).toBe(one.dialogue);
});

it('skips ambiguous cast names without discarding a valid camera setting',()=>{
  const src = {...one, characters:['陈明','陳明']};
  const plan=planShotCopy([src,two],0,1,['cast','camera'])!;
  expect(plan.next.characters).toEqual(two.characters);
  expect(plan.next.cameraAngle).toBe(one.cameraAngle);
  expect(plan.warnings.join(' ')).toContain('角色名');
});
