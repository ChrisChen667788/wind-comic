import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen} from '@testing-library/react';
import { ModelJobCheck } from '@/components/assets/model-job-check';
import type { GenerateJob } from '@/lib/stage-model-generate';

const first:GenerateJob={id:'one',status:'running',progress:35,prompt:'desk',category:'prop',grade:'white',credits:10,createdAt:'2026-01-01T00:00:00Z'};
const request=()=>({});
const advance=(ms:number)=>act(async()=>{await vi.advanceTimersByTimeAsync(ms)});
beforeEach(()=>vi.useFakeTimers());
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.useRealTimers();});

it('allows one manual GET, waits for it before rechecking and never treats another job as this one',async()=>{
  let release!:(r:Response)=>void;
  const read=vi.fn().mockImplementationOnce(()=>new Promise<Response>(resolve=>{release=resolve}))
    .mockResolvedValueOnce(Response.json({job:first}));
  vi.stubGlobal('fetch',read);
  const onProgress=vi.fn();
  render(<ModelJobCheck job={first} request={request} onProgress={onProgress}/>);
  expect(screen.getByText(/下次自动查询/)).toBeTruthy();
  const btn=screen.getByRole('button');
  fireEvent.click(btn);
  fireEvent.click(btn);
  await advance(9000);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith('/api/stage-models/generate/one',expect.objectContaining({method:'GET'}));
  await act(async()=>release(Response.json({job:{...first,id:'other'}})));
  expect(onProgress).not.toHaveBeenCalled();
  expect(screen.getByText(/不会重新提交/)).toBeTruthy();
  await advance(5999);
  expect(read).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(onProgress).toHaveBeenCalledWith(first);
  expect(screen.getByText(/上次查到进度/)).toBeTruthy();
});

it('keeps the next job moving when the first job is still importing and aborts on unmount',async()=>{
  const read=vi.fn(async(url:string,_init:RequestInit)=>url.endsWith('one')
    ? new Promise<Response>(()=>{}) : Response.json({job:{...first,id:'two',status:'done'}}));
  vi.stubGlobal('fetch',read);
  const done=vi.fn();
  const view=render(<>{[first,{...first,id:'two'}].map(job=><ModelJobCheck key={job.id} job={job} request={request} onProgress={done}/>)}</>);
  await advance(3000);
  expect(done).toHaveBeenCalledWith(expect.objectContaining({id:'two',status:'done'}));
  await advance(10000);
  expect(read).toHaveBeenCalledTimes(2);
  view.unmount();
  expect(read.mock.calls[0][1].signal?.aborted).toBe(true);
});

it.each([401,403,404])('pauses on HTTP %d, preserves a manual check and does not retry automatically',async status=>{
  const read=vi.fn(async()=>new Response(null,{status}));
  vi.stubGlobal('fetch',read);
  render(<ModelJobCheck job={first} request={request} onProgress={()=>{}}/>);
  await advance(3000);
  await advance(60000);
  expect(screen.getByText(/核对登录状态/)).toBeTruthy();
  expect(screen.queryByText(/下次自动查询/)).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
  await act(async()=>{fireEvent.click(screen.getByRole('button'));});
  expect(read).toHaveBeenCalledTimes(2);
});

it('shows retained files on terminal jobs without any automatic query',async()=>{
  const read=vi.fn();
  vi.stubGlobal('fetch',read);
  render(<ModelJobCheck job={{...first,status:'failed',fileUrl:'/original'}} request={request} onProgress={()=>{}}/>);
  expect(screen.getByText('已保留原文件')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  await advance(60000);
  expect(read).not.toHaveBeenCalled();
});
