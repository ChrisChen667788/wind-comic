import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {AssetViews,assetAnchor} from '@/components/project/asset-views';
import {indexViews,restoreViews,maxSaved} from '@/lib/asset-views';

const one={type:'character',name:'阿星',id:'n1',version:1,mediaUrls:['https://example.invalid/private']};
const two={...one,id:'n2',type:'scene',name:'海边'};
const board={...one,type:'storyboard',shotNumber:8,id:'b1',createdAt:'2026-01-01'};
const newer={...board,id:'b2',createdAt:'2026-01-02'};
const group=[one,two,board];
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();sessionStorage.clear();});

it('scopes stable ids and respects the current storyboard, even with duplicate names',()=>{
  const {index,groups}=indexViews('p',[...group,newer,{...one,id:'alien',projectId:'q'}, {...one,id:'n3'}]);
  expect([...index.keys()].sort()).toEqual(['b2','n1','n2','n3']);
  expect(groups.get('storyboard')?.map(item=>item.asset.id)).toEqual(['b2']);
  expect(assetAnchor('first')).not.toBe(assetAnchor('second'));
});
it('does not persist labels, media, or URL fields and returns to an item across views and reloads',()=>{
  const open=vi.fn();
  const screenFor=(account:string,project:string)=><AssetViews account={account} project={project} assets={group} open={open}/>;
  const {rerender,unmount}=render(screenFor('me','p'));
  const click=(name:RegExp)=>fireEvent.click(screen.getByRole('button',{name}));
  fireEvent.click(screen.getByText(/项目工作区/));
  click(/^固定$/);
  click(/^场景 ·/);
  click(/^定位$/);
  expect(open).toHaveBeenCalledWith('characters','n1');
  expect(JSON.stringify(sessionStorage)).not.toMatch(/海边|阿星|example.invalid/);
  rerender(screenFor('me','q'));
  expect(screen.queryByText('定位')).toBeNull();
  rerender(screenFor('other','p'));
  expect(screen.queryByText('定位')).toBeNull();
  unmount();render(screenFor('me','p'));
  fireEvent.click(screen.getByText(/项目工作区/));
  expect(screen.getByText('海边 · v1')).toBeTruthy();
  click(/^定位$/);
  click(/^清空固定项$/);
  expect(screen.queryByText('定位')).toBeNull();
});
it('never silently rebinds an old card after it was superseded',()=>{
  const props={account:'a',project:'p',open:vi.fn()};
  const {rerender}=render(<AssetViews {...props} assets={[board]}/>);
  fireEvent.click(screen.getByText(/项目工作区/));
  fireEvent.click(screen.getByText('分镜 · 1'));
  fireEvent.click(screen.getByText('固定'));
  rerender(<AssetViews {...props} assets={[board,newer]}/>);
  expect(screen.getByText(/原卡片已替换/)).toBeTruthy();
  expect(screen.queryByText('定位')).toBeNull();
  fireEvent.click(screen.getByText('移除'));
  expect(screen.queryByText(/原卡片已替换/)).toBeNull();
});
it('accepts only bounded state and deduplicates the pin set',()=>{
  for(const raw of ['{','null','{"view":"__proto__","saved":["id"]}','a'.repeat(20001)])
    expect(restoreViews(raw)).toEqual({view:'characters',saved:[]});
  const saved=[null,'','one','one',...Array.from({length:40},(_,i)=>String(i))];
  const set=restoreViews(JSON.stringify({view:'videos',saved})).saved;
  expect(set).toHaveLength(maxSaved);
  expect(set.slice(0,2)).toEqual(['one','0']);
});
it('keeps navigation available if storage is blocked',()=>{
  const denied=vi.fn(()=>{throw new Error('denied');});
  vi.stubGlobal('sessionStorage',{getItem:denied,setItem:denied});
  const root=render(<AssetViews account="x" project="p" assets={group} open={vi.fn()}/>);
  const page=within(root.container);
  fireEvent.click(page.getByText(/项目工作区/));
  fireEvent.click(page.getByText('固定'));
  expect(denied).toHaveBeenCalledTimes(2);
  expect(page.getByText(/只能在页面内/)).toBeTruthy();
  expect(page.getByText('定位')).toBeTruthy();
});


it('distinguishes equal names and versions in the picker and pins after a reorder, without showing ids',()=>{
  const open=vi.fn();
  const a={...one,id:'a-private-row'};
  const b={...one,id:'b-private-row'};
  const scene={...two,name:one.name};
  const panel=(assets:typeof one[])=><AssetViews project="p" account="user" open={open} assets={assets}/>;
  const {rerender}=render(panel([b,a,scene]));
  fireEvent.click(screen.getByText(/项目工作区/));
  const second=screen.getByRole('button',{name:'阿星 · v1 · 同名 2/2'});
  fireEvent.click(second);
  expect(open).toHaveBeenLastCalledWith('characters',b.id);
  fireEvent.click(within(second.closest('li')!).getByText('固定'));
  rerender(panel([a,scene,b]));
  fireEvent.click(screen.getByRole('button',{name:'场景 · 1'}));
  expect(screen.getByText('角色 · 阿星 · v1 · 同名 2/2')).toBeTruthy();
  expect(screen.getByRole('button',{name:'阿星 · v1'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'定位'}));
  expect(open).toHaveBeenLastCalledWith('characters',b.id);
  expect(document.body.textContent).not.toContain('private-row');
  rerender(panel([a,scene]));
  expect(screen.getByText(/原卡片已替换/)).toBeTruthy();
  expect(screen.queryByText('定位')).toBeNull();
});
