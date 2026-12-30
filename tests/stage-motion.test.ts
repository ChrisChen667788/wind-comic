import { expect, it } from 'vitest';
import { cameraAt, keyCamera, parseCameraPath, type CameraPath } from '@/lib/stage-motion';

const p:CameraPath={
  start:{x:-1,z:1,yawDeg:175,lens:'24'},hold:{x:1,z:3,yawDeg:-175,lens:'35',pitchDeg:16},
  end:{x:3,z:5,yawDeg:-120,lens:'50',heightM:2.5},durationMs:5000,pauseMs:1000,easing:'linear',
};

it('scrubs to the same sample forwards and backwards with no accumulated delta',()=>{
  const samples=Array.from({length:501},(_,i)=>cameraAt(p,i*10));
  const back=Array.from({length:501},(_,i)=>cameraAt(p,5000-i*10));
  expect(samples).toEqual(back.reverse());
  expect(cameraAt(p,1000)).toMatchObject({x:0,z:2,pitchDeg:8,yawDeg:-180,lens:'24'});
  expect(cameraAt(p,4000)).toMatchObject({x:2,z:4,pitchDeg:8,heightM:2.05,lens:'35'});
  for(const ms of [2000,2376,2999,3000])expect(cameraAt(p,ms)).toEqual(keyCamera(p.hold));
  expect(cameraAt(p,-1)).toEqual(keyCamera(p.start));
  expect(cameraAt(p,5100)).toEqual(keyCamera(p.end));
  expect(cameraAt(p,0)).not.toBe(p.start);
  expect(cameraAt({...p,pauseMs:0},2500)).toEqual(keyCamera(p.hold));
});

it('eases the two legs independently without stretching the stationary interval',()=>{
  const smooth = {...p,easing:'smooth' as const};
  expect(cameraAt(smooth,500).x).toBeLessThan(cameraAt(p,500).x);
  expect(cameraAt(smooth,4500).x).toBeGreaterThan(cameraAt(p,4500).x);
  expect(cameraAt(smooth,2500)).toEqual(cameraAt(p,2500));
});

it.each([{pauseMs:-1},{durationMs:400},{durationMs:123000},{hold:[]},{pauseMs:4900},{easing:'free'},
  {start:{...p.start,lens:'wide'}},{end:{...p.end,pitchDeg:100}},{hold:{...p.hold,heightM:NaN}},
  {start:{...p.start,z:13}},{end:{...p.end,x:'2'}}])('rejects invalid motion %#',invalid=>{
  expect(parseCameraPath({...p,...invalid})).toBeNull();
});
