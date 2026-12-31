import {expect,it,vi} from 'vitest';
import {render,screen,fireEvent} from '@testing-library/react';
import {AssetLineage} from '@/components/project/asset-lineage';
import {inputLinks, inputCaption, lineageIndex, revisionDetails} from '@/lib/asset-lineage';
import {assetReferenceKeys,traceReferences} from '@/lib/reference-trace-server';

const still='https://example.invalid/board', style='https://example.invalid/style';
const trace=(project:string,name:string)=>assetReferenceKeys(project,[name]);
const layer={id:'b',projectId:'p',type:'storyboard',version:3,name:'夜景',referenceKeys:trace('p',still),
  data:{picked:true,fromCandidate:'cand-2',variantLabel:'中心对称',cameraSpec:{shotSize:'MS',lens:'35',angle:'unknown'},
    referenceTrace:traceReferences('p',[style],[['style',style]])}};
const palette={...layer,id:'s',type:'styleBible',referenceKeys:trace('p',style),data:{
  referenceTrace:traceReferences('p',[still],[['shot',still]])}};
const clip={id:'v',type:'video',name:'视频',version:2,shotNumber:5,data:{duration:3, prompt:still,
  referenceTrace:traceReferences('p',[still,style],[['cast',style],['style',style],['shot',still,5]],still)}};
const index=lineageIndex('p',[clip,layer,palette]);
it('resolves the first frame and keeps both roles on a second input',()=>{
  const inputs=inputLinks(index,'v')!;
  expect(inputs.map(i=>i.candidates)).toEqual([['b'],['s']]);
  expect(inputCaption(inputs[0].node)).toBe('首帧 · 第 5 镜 · 当前分镜');
  expect(inputCaption(inputs[1].node)).toBe('角色设计 · 风格参考');
});
it('never selects a winner by row order, project or file name',()=>{
  const isolated=lineageIndex('p',[clip,layer,{...layer,id:'x',projectId:'another'},
    {...layer,id:'new',version:4},{...layer,id:'similar',referenceKeys:[]}]);
  expect(inputLinks(isolated,'v')!.map(i=>i.candidates)).toEqual([['b','new'],[]]);
  expect(inputLinks(isolated,'x')).toBeUndefined();
});
it('keeps only known settings and ignores free text and arbitrary labels',()=>{
  expect(revisionDetails(layer)).toEqual(expect.arrayContaining(['采用第 2 格 · 中心对称','中景']));
  expect(revisionDetails({...layer,data:{picked:true,fromCandidate:'cand-2',variantLabel:still,duration:Infinity,cameraSpec:{lens:still}}})).toEqual(['采用第 2 格']);
  expect(revisionDetails(clip)).toEqual(['3 秒']);
});
it('traverses two levels of an old input, stops a cycle, and exposes only current card actions',()=>{
  const open=vi.fn();
  const {container}=render(<AssetLineage index={index} result="v" locate={new Map([['s',open]])}/>);
  expect(screen.getAllByText('定位原件')).toHaveLength(1);
  fireEvent.click(screen.getByText('定位原件'));
  expect(open).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getAllByText('继续上溯')[0]);
  expect(screen.getByText(/采用第 2 格/)).toBeTruthy();
  fireEvent.click(screen.getByText('继续上溯'));
  expect(screen.getByText('已在路径中')).toBeTruthy();
  expect(screen.queryByText('继续上溯')).toBeNull();
  fireEvent.click(screen.getByText('返回上一层'));
  expect(screen.getByText(/上溯 1 层/)).toBeTruthy();
  expect(container.innerHTML).not.toMatch(/example.invalid|<a |<img /);
});

it('rechecks every edge when the selected result changes inputs, even when the old assets still exist',()=>{
  const panel=(graph:typeof index)=><AssetLineage index={graph} result="v" locate={new Map()}/>;
  const {rerender}=render(panel(index));
  fireEvent.click(screen.getAllByText('继续上溯')[0]);
  fireEvent.click(screen.getByText('继续上溯'));
  expect(screen.getByText(/上溯 2 层/)).toBeTruthy();
  const revised={...clip,data:{referenceTrace:traceReferences('p',[style],[['style',style]])}};
  rerender(panel(lineageIndex('p',[layer,palette,revised])));
  expect(screen.getByRole('status').textContent).toContain('来源连线已变化');
  expect(screen.queryByText(/上溯 2 层/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'返回有效来源'}));
  expect(screen.getByText(/上溯 0 层/)).toBeTruthy();
  expect(screen.getByText('视频')).toBeTruthy();
});
it('can return to the nearest valid parent after an upstream record is removed',()=>{
  const panel=(graph:typeof index)=><AssetLineage index={graph} result="v" locate={new Map()}/>;
  const {rerender}=render(panel(index));
  fireEvent.click(screen.getAllByText('继续上溯')[0]);
  fireEvent.click(screen.getByText('继续上溯'));
  rerender(panel(lineageIndex('p',[clip,layer])));
  fireEvent.click(screen.getByRole('button',{name:'返回有效来源'}));
  expect(screen.getByText(/上溯 1 层/)).toBeTruthy();
  expect(screen.getByText(/采用第 2 格/)).toBeTruthy();
  expect(screen.getByText('没有可匹配的项目原件')).toBeTruthy();
  rerender(panel(lineageIndex('p',[layer])));
  expect(screen.getByRole('status').textContent).toContain('结果已移除');
  expect(screen.queryByText(/采用第 2 格/)).toBeNull();
});
