import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { compareAxis, sharedCast } from '@/lib/stage-axis';
import { StageAxisReview } from '@/components/project/stage-axis-review';
import type { StageScene } from '@/lib/stage-blocking';

const old: StageScene = { camera: {x:0,z:1,yawDeg:0}, actors: [
  {id:'a',name:'白',x:-1,z:5},{id:'b',name:'黑',x:1,z:5},
]};
const next = (z:number): StageScene => ({camera:{...old.camera,z},actors:[
  {id:'a',name:'黑',x:1,z:5},{id:'b',name:'白',x:-1,z:5},
]});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

it('compares named positions across changed cast order and handles axis ambiguity',()=>{
  expect(compareAxis(old,next(4),'白','黑')).toMatchObject({then:-4,now:-1,crossed:false});
  expect(compareAxis(old,next(8),'白','黑')).toMatchObject({then:-4,now:3,crossed:true});
  expect(compareAxis(old,next(5.02),'黑','白')).toMatchObject({crossed:false,onLine:true});
  expect(compareAxis(old,next(8),'白','白')).toBeNull();
  expect(sharedCast(old,{...old,actors:[...old.actors,{...old.actors[0],id:'c'}]}).map(c=>c.name)).toEqual(['黑']);
  expect(sharedCast(old,{...old,actors:[{...old.actors[0],name:'蓝'}]})).toEqual([]);
});

it('compares an explicit snapshot and keeps one warning while the camera moves on the other side',async()=>{
  const request = vi.fn(async()=>Response.json({shotNumber:1,scene:old}));
  vi.stubGlobal('fetch',request);
  const update=vi.fn();
  const ui=(z:number, marked=false)=><StageAxisReview projectId="film" shotNumber={2} scene={{...next(z),intentionalCrossing:marked}} change={update}/>;
  const view=render(ui(2));
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('核对上镜视线轴'));
  await screen.findByText(/在视线轴同侧/);
  view.rerender(ui(8));
  const msg=screen.getByRole('status');
  expect(msg.textContent).toContain('机位已越轴');
  const observations: MutationRecord[] = [];
  const watcher = new MutationObserver(mutations => observations.push(...mutations));
  watcher.observe(msg,{subtree:true,childList:true,characterData:true});
  for(const z of [9,10,11])view.rerender(ui(z));
  await Promise.resolve();
  expect(observations).toHaveLength(0);
  watcher.disconnect();
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByLabelText('本镜有意越轴'));
  expect(update).toHaveBeenCalledWith(true);
  view.rerender(ui(10,true));
  expect(screen.getByRole('status').textContent).toContain('已注明');
});

it('ignores stale shots and recovers after a failed read', async()=>{
  const request=vi.fn().mockResolvedValueOnce(Response.json({shotNumber:4,scene:old}))
    .mockResolvedValueOnce(Response.json({shotNumber:1,scene:old}));
  vi.stubGlobal('fetch',request);
  const v=render(<StageAxisReview projectId="x" shotNumber={2} scene={next(8)} change={()=>{}}/>);
  fireEvent.click(screen.getByText('核对上镜视线轴'));
  await screen.findByText(/无法读取/);
  fireEvent.click(screen.getByText('核对上镜视线轴'));
  await waitFor(()=>expect(screen.getByRole('status').textContent).toContain('机位已越轴'));
  v.unmount();
  render(<StageAxisReview projectId="x" shotNumber={1} scene={old} change={()=>{}}/>);
  expect(screen.queryByText('核对上镜视线轴')).toBeNull();
});

it('clears previous shot results when changing project or shot in the open panel', async () => {
  const request = vi.fn(async () => Response.json({ shotNumber: 1, scene: old }));
  vi.stubGlobal('fetch', request);
  const review = (projectId: string, shotNumber: number) =>
    <StageAxisReview projectId={projectId} shotNumber={shotNumber} scene={next(8)} change={() => {}} />;
  const view = render(review('first', 2));
  fireEvent.click(screen.getByText('核对上镜视线轴'));
  await screen.findByText(/机位已越轴/);
  view.rerender(review('second', 2));
  expect(screen.queryByLabelText('视线轴起点')).toBeNull();
  expect(screen.queryByText(/机位已越轴/)).toBeNull();
  fireEvent.click(screen.getByText('核对上镜视线轴'));
  await screen.findByText(/机位已越轴/);
  view.rerender(review('second', 3));
  expect(screen.queryByText(/机位已越轴/)).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});
