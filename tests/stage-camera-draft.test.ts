import { afterEach, expect, it, vi } from 'vitest';
import { validStageSnapshot, cameraDraftKey, readCameraDraft, saveCameraDraft, clearCameraDraft } from '@/lib/stage-camera-draft';
const base = {camera:{x:0,z:1,yawDeg:0,lens:'35' as const}};
const edited = {camera:{...base.camera,lens:'50' as const,extra:'private'},lighting:'cool' as const,actors:[{name:'private'}]};
const key = cameraDraftKey('first','project',1,'asset')!;
afterEach(()=>{ vi.restoreAllMocks(); vi.unstubAllGlobals(); sessionStorage.removeItem(key); });

it('only stores the camera and light and scopes them to the logged-in viewer and specific storyboard', () => {
  expect(saveCameraDraft(key,base,edited)).toBe(true);
  expect(sessionStorage.getItem(key)).not.toContain('private');
  expect(readCameraDraft(key,base)).toMatchObject({camera:{lens:'50'},lighting:'cool'});
  for (const other of [cameraDraftKey('second','project',1,'asset'),cameraDraftKey('first','other',1,'asset'),
    cameraDraftKey('first','project',2,'asset'),cameraDraftKey('first','project',1,'new')]) {
    expect(readCameraDraft(other!,base)).toBeNull();
  }
  expect(cameraDraftKey('','project',1,'asset')).toBeUndefined();
  expect(cameraDraftKey('first','project',1,'')).toBeUndefined();
  clearCameraDraft(key);
  expect(readCameraDraft(key,base)).toBeNull();
});
it('does not resurrect stale changes over a newer server camera', () => {
  saveCameraDraft(key,base,edited);
  expect(readCameraDraft(key,{camera:{...base.camera,x:7}})).toBeNull();
  expect(sessionStorage.getItem(key)).toBeNull();
});
it('ignores corrupt data, out-of-range pitch, expired entries and denied storage', () => {
  sessionStorage.setItem(key,'{');
  expect(readCameraDraft(key,base)).toBeNull();
  saveCameraDraft(key,base,{camera:{...base.camera,pitchDeg:93}});
  expect(readCameraDraft(key,base)).toBeNull();
  saveCameraDraft(key,base,edited);
  vi.spyOn(Date,'now').mockReturnValue(Date.now()+86400001);
  expect(readCameraDraft(key,base)).toBeNull();
  vi.stubGlobal('sessionStorage', {setItem(){throw Error('storage blocked')}});
  expect(saveCameraDraft(key,base,edited)).toBe(false);
});

it('accepts only a successful read for the selected shot or confirmed empty stage',()=>{
  const scene = {...base, actors:[]};
  expect(validStageSnapshot({shotNumber:1,scene:null},1)?.scene).toBeNull();
  expect(validStageSnapshot({shotNumber:1,scene},1)?.scene).toEqual(scene);
  for (const bad of [null, {shotNumber:2,scene}, {shotNumber:1}, {shotNumber:1,scene:{camera:{},actors:[]}}]) {
    expect(validStageSnapshot(bad,1)).toBeNull();
  }
});
