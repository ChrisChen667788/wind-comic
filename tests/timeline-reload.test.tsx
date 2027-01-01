import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { CinemaTimeline } from '@/components/project/cinema-timeline';

const timeline = (duration = 5) => Response.json({
  revision: 'r' + duration,
  totalDuration: duration,
  shots: [{ shotId: 'first', shotNumber: 1, duration, dialogue: '下一站。', characters: [] }],
  tracks: { bgm: [], subtitle: [], narration: [] },
});
const unavailable = () => Response.json({error: '读回失败'}, {status:503});
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe(){} disconnect(){} unobserve(){} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows a retry action instead of treating a failed first load as an empty script', async () => {
  const api = vi.fn().mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(timeline());
  vi.stubGlobal('fetch', api);
  render(<CinemaTimeline projectId="one" canEdit={false}/>);
  fireEvent.click(await screen.findByRole('button',{name:'重新读取'}));
  expect(await screen.findByText(/1 镜 · 5s/)).toBeVisible();
  expect(screen.getByRole('button',{name:'生成解说音轨'})).toBeDisabled();
  expect(api).toHaveBeenCalledTimes(2);
});

it('only re-reads after a confirmed save, even if the next GET fails twice', async () => {
  const requests:string[]=[];
  let reads=0;
  vi.stubGlobal('fetch',vi.fn(async (_url:string, opts?:RequestInit)=>{
    const method=opts?.method || 'GET';
    requests.push(method);
    if(method==='POST') return Response.json({ok:true});
    reads++;
    return reads===1 ? timeline() : reads<4 ? unavailable() : timeline(8);
  }));
  const saved=vi.fn();
  render(<CinemaTimeline projectId="two" onSaved={saved}/>);
  const duration=await screen.findByRole('combobox',{name:'镜头 1 时长（秒）'});
  expect(screen.getByRole('combobox',{name:'修剪用途'})).toHaveValue('internal');
  fireEvent.change(duration,{target:{value:'8'}});
  fireEvent.click(screen.getByRole('button',{name:'保存'}));
  await waitFor(()=>expect(saved).toHaveBeenCalledTimes(1));
  for(let i=0;i<2;i++){
    expect(await screen.findByRole('alert')).toHaveTextContent('时间线已保存');
    expect(screen.queryByRole('button',{name:'保存'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'重新读取'}));
  }
  expect(await screen.findByText(/1 镜 · 8s/)).toBeVisible();
  expect(screen.getByRole('button',{name:'保存'})).toBeDisabled();
  expect(requests).toEqual(['GET','POST','GET','GET','GET']);
});
