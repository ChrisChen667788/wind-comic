import { expect, it } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { lightCue, parseLightRig, DEFAULT_RIG } from '@/lib/stage-light-rig';
import { validateStagePayload, reuseStageSetup, type StageScene } from '@/lib/stage-blocking';
import { readCameraDraft, saveCameraDraft } from '@/lib/stage-camera-draft';
import { StageLightPanel } from '@/components/project/stage-light-panel';

const scene: StageScene = { camera:{x:0,z:1,yawDeg:0}, actors:[], lighting:'cool' };
const rig = {...DEFAULT_RIG, fill:1, ambient:0};
it('retains the old cues for old setups and a return to initial settings', () => {
  expect(lightCue()).toBe('');
  expect(lightCue('cool')).toBe('cool blue key light');
  expect(lightCue('warm', DEFAULT_RIG)).toBe('warm amber key light');
  expect(lightCue('warm',{...rig,key:0})).not.toContain('warm');
  expect(parseLightRig({...rig,key:1.237,internal:'hidden'})).toEqual({...rig,key:1.24});
});
it('does not accept unbounded, incomplete or unknown light rigs', () => {
  for(const invalid of [null, [], 0, {}, {...rig,version:3}, {...rig,fill:NaN}, {...rig,ambient:-1},
    {...rig,key:'2'}, {...rig,key:Infinity}, {...rig,key:3.01}]) {
    expect(validateStagePayload({...scene,lightRig:invalid},()=>false).ok).toBe(false);
  }
});
it('copies a snapshot only on explicit reuse of lighting', () => {
  const source:StageScene = {camera:{...scene.camera,x:3},actors:[],lightRig:rig,lighting:'warm'};
  const copy = reuseStageSetup(scene,source);
  expect(copy.lightRig).toEqual(rig);
  expect(copy.lightRig).not.toBe(rig);
  expect(reuseStageSetup(scene,source,true)).toEqual({...scene,camera:source.camera});
  expect(reuseStageSetup(source,scene).lightRig).toBeUndefined();
});
it('includes only valid channels in a draft and refuses a stale baseline', () => {
  const key = 'lighting-fixture';
  try {
    const input = {...rig,private:'do not persist'};
    expect(saveCameraDraft(key,scene,{...scene,lightRig:input})).toBe(true);
    expect(sessionStorage.getItem(key)).not.toContain(input.private);
    expect(readCameraDraft(key,scene)?.lightRig).toEqual(rig);
    expect(readCameraDraft(key,{...scene,lightRig:DEFAULT_RIG})).toBeNull();
  } finally { sessionStorage.removeItem(key); }
});
it('keeps edited channels independent and restores the last saved rig', () => {
  function Fixture() {
    const [current,set] = useState<StageScene>({...scene,lightRig:rig});
    return <StageLightPanel scene={current} saved={{lightRig:rig}} change={patch=>set(s=>({...s,...patch}))} />;
  }
  render(<Fixture />);
  const input = (label:string)=>screen.getByLabelText(label+'强度') as HTMLInputElement;
  fireEvent.change(input('辅光'),{target:{value:1.24}});
  expect(input('辅光').value).toBe('1.24');
  expect(input('环境光').value).toBe('0');
  fireEvent.click(screen.getByText('恢复默认强度'));
  expect(input('辅光').value).toBe('0');
  fireEvent.click(screen.getByText('还原已存布光'));
  expect(input('辅光').value).toBe('1');
  expect(input('环境光').value).toBe('0');
});
