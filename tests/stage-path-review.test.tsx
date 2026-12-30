import { afterEach, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { reviewCameraPath } from '@/lib/stage-path-review';
import { cameraAt, type CameraPath } from '@/lib/stage-motion';
import type { StageScene, StageProp } from '@/lib/stage-blocking';
import { StagePathReview } from '@/components/project/stage-path-review';

const wall:StageProp = {id:'test',modelId:'builtin:wall',name:'薄墙',url:'/stage-models/wall.glb',size:{w:0.04,h:3,d:4},
  solid:true,category:'prop',x:-1,z:2,yawDeg:30};
const path: CameraPath={start:{x:-3,z:2,yawDeg:179},hold:{x:3,z:2,yawDeg:-179},end:{x:3,z:2,yawDeg:-179},
  durationMs:600,pauseMs:200,easing:'smooth'};
const base:StageScene={camera:path.start,actors:[],props:[wall]};
afterEach(cleanup);

it('finds a thin rotated obstacle between samples, coalesces speed warnings, and handles a short angular wrap',()=>{
  const warnings=reviewCameraPath(base,path);
  const hit=warnings.find(w=>w.type==='collision')!;
  expect(hit.ms).toBeGreaterThan(0);
  expect(hit.ms).toBeLessThan(100);
  expect(Math.abs(cameraAt(path,hit.ms).x-wall.x)).toBeLessThan(.025);
  expect(warnings.filter(w=>w.type==='speed')).toHaveLength(1);
  for(const prop of [{...wall,yM:3},{...wall,solid:false}]){
    expect(reviewCameraPath({...base,props:[prop]},path).some(w=>w.type==='collision')).toBe(false);
  }
});

it('checks room boundary crossings, not stationary cameras within a room',()=>{
  const room:StageProp={...wall,x:0,category:'scene',yawDeg:0,size:{w:4,h:3,d:4}};
  const scene={...base,props:[room]};
  const fixed={x:0,z:2,yawDeg:0};
  expect(reviewCameraPath(scene,{...path,start:fixed,hold:fixed,end:fixed})).toHaveLength(0);
  const leaving={...path,start:fixed,hold:{...fixed,x:3},end:{...fixed,x:3}};
  const hit=reviewCameraPath(scene,leaving).find(w=>w.type==='collision')!;
  expect(cameraAt(leaving,hit.ms).x).toBeCloseTo(2,1);
});

it('keeps a continuous obstruction as one interval and identifies rapid camera rotation',()=>{
  const still={x:0,z:0,yawDeg:0};
  const scene={camera:still,actors:[{id:'a',name:'甲',x:0,z:5}],props:[{...wall,x:0,yawDeg:0,size:{w:2,h:3,d:.3}}]};
  const hold={...path,start:still,hold:still,end:still};
  const result=reviewCameraPath(scene,hold).filter(w=>w.type==='occlusion');
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({ms:0,until:path.durationMs});
  expect(reviewCameraPath(base,{...hold,end:{...still,yawDeg:70}}).some(w=>w.message.includes('转动过快'))).toBe(true);
});

it('locates a warning and marks results stale only after a path or layout change',()=>{
  const seek=vi.fn();
  const ui=(scene:StageScene)=><StagePathReview path={path} scene={scene} seek={seek}/>;
  const view=render(ui(base));
  fireEvent.click(screen.getByText('检查运镜路径'));
  fireEvent.click(screen.getByText(/穿过实心道具/));
  expect(seek).toHaveBeenCalledWith(reviewCameraPath(base,path)[0].ms);
  view.rerender(ui({...base,camera:path.hold}));
  expect(screen.getByText(/穿过实心道具/)).toBeTruthy();
  view.rerender(ui({...base,props:[]}));
  expect(screen.queryByText(/穿过实心道具/)).toBeNull();
  expect(screen.getByText(/站位或路径已变/)).toBeTruthy();
});

it.each(['linear', 'smooth'] as const)('locates a fast %s pass through an actor between samples', easing => {
  const motion = { ...path, easing };
  const check = (z: number) => reviewCameraPath({
    camera: motion.start, actors: [{ id: 'actor', name: '相宜', x: -1.5, z }],
  }, motion).filter(w => w.type === 'collision');
  const hits = check(2);
  expect(hits).toHaveLength(1);
  expect(hits[0].message).toContain('相宜');
  expect(hits[0].ms).toBeGreaterThan(0);
  expect(hits[0].ms).toBeLessThan(100);
  expect(Math.abs(cameraAt(motion, hits[0].ms).x + 1.5)).toBeLessThan(.03);
  expect(check(2.36)).toHaveLength(0);
});
