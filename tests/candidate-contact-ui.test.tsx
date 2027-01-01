import { afterEach, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CandidateGridModal } from '@/components/project/candidate-grid-modal';

vi.mock('@/lib/auth',()=>({getToken:()=>null}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

const candidates = Array.from({length:4},(_,i)=>({id:'c'+i,index:i,imageUrl:'/c'+i,variantLabel:'构图'+i}));
function mount(kind:'ok'|'incomplete'|'budget'|'stale'|'compare'='ok') {
  const onPick=vi.fn();
  const writes:unknown[]=[];
  const mock=vi.fn(async (_url:string,init:RequestInit)=>{
    if (_url.includes('review?')) {
      expect(new URL(_url,'http://localhost').searchParams.get('setId')).toBe('set-2');
      return Response.json({setId:'set-2',owner:true,tiles:candidates,revision:'reviewed',current:'/existing',proposed:'c1'});
    }
    const data=JSON.parse(String(init.body));
    if (data.pickedId || data.undoReceipt) {
      writes.push(data);
      if (kind==='stale'||(kind==='compare' && writes.length===1)) return Response.json({error:'分镜已改变，请刷新。'},{status:409});
      return Response.json(data.undoReceipt ? {undone:true,imageUrl:'/old'} : {imageUrl:'/new',receipt:'saved'});
    }
    if (kind==='budget') return new Response('budget',{status:402});
    const events:unknown[]=candidates.map(candidate=>({type:'candidate',data:{candidate}}));
    if (kind!=='incomplete') events.push({type:'complete',data:{setId:'set-2',revision:kind==='compare'?'original':undefined,candidates,settings:{
      aspectRatio:'9:16',count:4,estimatedUnitCny:.3,referenceCount:2,styleReference:false,
    }}});
    return new Response(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''));
  });
  vi.stubGlobal('fetch',mock);
  render(<CandidateGridModal projectId="film" shotNumber={5} onPick={onPick} onCancel={()=>{}} basePrompt="a rainy station" />);
  fireEvent.click(screen.getByText('生成候选'));
  return {writes,onPick};
}
it('compares without writing, freezes the actual batch settings and sends the receipt when undoing',async()=>{
  const {writes,onPick}=mount();
  await screen.findByText(/按请求 4 张预估 ¥1.20/);
  const tile = (i:number)=>screen.getByRole('button',{name:'构图'+i});
  fireEvent.click(tile(0));
  fireEvent.keyDown(tile(0),{key:'ArrowRight'});
  expect(document.activeElement).toBe(tile(1));
  fireEvent.keyDown(tile(1),{key:'ArrowDown'});
  expect(document.activeElement).toBe(tile(3));
  fireEvent.click(screen.getByText('16:9'));
  expect(screen.getByText(/本批 9:16/)).toBeTruthy();
  expect(writes).toHaveLength(0);
  fireEvent.click(screen.getByText('采用选中帧'));
  await screen.findByText('撤回采用');
  expect(writes).toEqual([{shotNumber:5,pickedId:'c3',setId:'set-2'}]);
  expect(onPick).toHaveBeenCalledWith('/new');
  fireEvent.click(screen.getByText('撤回采用'));
  await waitFor(()=>expect(onPick).toHaveBeenLastCalledWith('/old'));
  expect(writes[1]).toEqual({shotNumber:5,undoReceipt:'saved'});
});
it('cannot adopt a partially received batch',async()=>{
  const {writes}=mount('incomplete');
  expect((await screen.findByRole('alert')).textContent).toContain('未收到已保存');
  expect(screen.queryByText('采用选中帧')).toBeNull();
  expect(writes).toHaveLength(0);
});
it('shows a budget rejection before any pick',async()=>{
  const {onPick}=mount('budget');
  expect((await screen.findByRole('alert')).textContent).toContain('预算不足');
  expect(onPick).not.toHaveBeenCalled();
});
it('does not report success after a stale pick',async()=>{
  const {onPick}=mount('stale');
  fireEvent.click(await screen.findByText('采用选中帧'));
  expect((await screen.findByRole('alert')).textContent).toContain('分镜已改变');
  expect(onPick).not.toHaveBeenCalled();
});

it('keeps the losing tile and requires a new decision on the refreshed revision',async()=>{
  const {writes,onPick}=mount('compare');
  fireEvent.click(await screen.findByRole('button',{name:'构图3'}));
  fireEvent.click(screen.getByText('采用选中帧'));
  expect((await screen.findByAltText('团队推荐')).getAttribute('src')).toBe('/c1');
  expect(screen.getByAltText('我的选择').getAttribute('src')).toBe('/c3');
  expect(screen.getByAltText('当前分镜').getAttribute('src')).toBe('/existing');
  expect(onPick).not.toHaveBeenCalled();
  expect(writes).toEqual([{shotNumber:5,setId:'set-2',pickedId:'c3',revision:'original'}]);
  fireEvent.click(screen.getByText('采用我的选择'));
  await waitFor(()=>expect(onPick).toHaveBeenCalledWith('/new'));
  expect(writes[1]).toEqual({shotNumber:5,setId:'set-2',pickedId:'c3',revision:'reviewed'});
});
