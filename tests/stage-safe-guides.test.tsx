import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { cropWindow } from '@/components/project/stage-safe-guides';
import { DirectorStageModal } from '@/components/project/director-stage-modal';
import { renderStageSketch } from '@/lib/stage-sketch';
import type { StageScene } from '@/lib/stage-blocking';

afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('centres the exact area retained by an aspect conversion in both directions',()=>{
  expect(cropWindow('16:9','9:16')).toEqual({width:81/256,height:1,vertical:true});
  expect(cropWindow('9:16','16:9')).toEqual({height:81/256,width:1,vertical:false});
  expect(cropWindow('9:16','')).toEqual({height:1,width:1,vertical:true});
});

it.each(['16:9','9:16'])('keeps guides out of the saved scene and PNG at %s',async aspect=>{
  const data:StageScene[]=[];
  vi.stubGlobal('fetch',vi.fn(async (_url,init)=>{
    if(init?.method==='POST')data.push(JSON.parse(init.body));
    return Response.json({saved:true,models:[]});
  }));
  const initial:StageScene={camera:{x:0,z:0,yawDeg:0},actors:[{id:'a',x:0,z:5}]};
  render(<DirectorStageModal aspect={aspect} initialScene={initial} initialSafeArea projectId="p" shotNumber={1} onClose={()=>{}}/>);
  expect(!!document.querySelector('[data-stage-guides]')).toBe(aspect==='9:16');
  fireEvent.click(screen.getByText(/安全构图区/));
  const target=screen.getByLabelText('模拟居中裁切');
  fireEvent.change(target,{target:{value:aspect==='9:16'?'16:9':'9:16'}});
  fireEvent.click(screen.getByLabelText('字幕带'));
  expect(document.querySelector('[data-guide-caption]')).toBeTruthy();
  expect(document.querySelector('svg [data-stage-guides]')).toBeNull();
  expect(data).toEqual([]);
  const save=screen.getByText('保存站位') as HTMLButtonElement;
  fireEvent.click(save);
  await waitFor(()=>expect(data.length===1 && !save.disabled).toBe(true));
  fireEvent.click(screen.getByText('关闭全部辅助线'));
  expect(document.querySelector('[data-stage-guides]')).toBeNull();
  fireEvent.click(save);
  await waitFor(()=>expect(data.length===2 && !save.disabled).toBe(true));
  expect(data[0]).toEqual({...initial,shotNumber:1,props:[]});
  expect(data[1]).toEqual(data[0]);
  const png=(s:StageScene)=>renderStageSketch({...s,aspect},aspect==='9:16'?{width:180,height:320}:{width:320,height:180});
  expect(png(data[0]).equals(png(data[1]))).toBe(true);
});
