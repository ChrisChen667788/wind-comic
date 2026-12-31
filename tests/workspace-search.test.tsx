import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AssetViews } from '@/components/project/asset-views';
import { indexViews } from '@/lib/asset-views';
import { searchWorkspace, workspaceSearchIndex } from '@/lib/workspace-search';
import type { BoardCheck } from '@/lib/board-lock';

const first = { id: 'a', type: 'storyboard', name: '回望', version: 2, shotNumber: 2, createdAt: '2026-05-01' };
const second = { ...first, id: 'b', shotNumber: 7 };
const assets = [
  first, second, { ...first, id: 'v', type: 'video', data: { status: 'failed', taskLog: 'log-only' } },
  { ...first, id: 'x', name: '旧镜', createdAt: '2026-04-01' },
  { ...first, id: 'foreign', projectId: 'z', name: '外部' },
  { id: 'c', type: 'character', name: '小冬', version: 1, mediaUrls: ['private-path'] },
  { id: 's', type: 'scene', name: '车站', version: 1 },
];
const scripts = new Map([2, 7].map(n => [n, {
  characters: ['小冬'], action: '挥手', dialogue: '一路顺风', emotion: '笑',
  scriptSource: { revision: 'r', scene: n + 1, kind: 'scene' as const },
}]));
const checks: BoardCheck[] = [{ board: 'a', number: 2, revision: 'r', version: 2, state: 'locked', videos: [{ id: 'v', reviewed: false }] }];
const rows = workspaceSearchIndex(indexViews('p', assets).index.values(), { scripts, checks });
afterEach(() => { cleanup(); sessionStorage.clear(); });

it('combines dialogue, cast, full width numbers, task status and reviews across the four views', () => {
  const ids = (q: string) => searchWorkspace(rows, q).map(v => v.item.asset.id);
  expect(ids('一路 小冬 第３场 审片 失败')).toEqual(['v']);
  expect(ids('待复核 FAILED')).toEqual(['v']);
  expect(ids('挥手 已锁定')).toEqual(['a']);
  expect(ids('小冬 第7镜')).toEqual(['b']);
  expect(ids('角色 小冬')).toEqual(['c']);
  expect(ids('车站')).toEqual(['s']);
  expect(ids('  ')).toEqual([]);
  for (const q of ['log-only', 'private-path', '旧镜', '外部']) expect(ids(q)).toEqual([]);
});

it('shows scene and shot for homonyms, protects IME, and navigates by stable id', () => {
  const open = vi.fn();
  render(<AssetViews account="a" project="p" {...{ assets, scripts, checks, open }} />);
  fireEvent.click(screen.getByText(/项目工作区/));
  const input = screen.getByRole('searchbox');
  const key = (key: string, isComposing = false) => fireEvent.keyDown(input, { key, isComposing });
  fireEvent.change(input, { target: { value: '分镜 回望' } });
  expect(screen.getByRole('button', { name: /第 3 场 · 第 2 镜 · 回望/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /第 8 场 · 第 7 镜 · 回望/ })).toBeTruthy();
  key('Enter', true);
  expect(open).not.toHaveBeenCalled();
  key('ArrowDown'); key('Enter');
  expect(open).toHaveBeenCalledWith('storyboard', 'b');
  key('ArrowUp'); key('Enter');
  expect(open).toHaveBeenLastCalledWith('storyboard', 'a');
  key('Escape'); key('Enter');
  expect(open).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(sessionStorage)).not.toContain('回望');
});

it('paginates results and clears searches on account change', () => {
  const many = Array.from({ length: 78 }, (_, i) => ({ type: 'character', name: '演员', version: 1, id: String(i) }));
  const page = (account: string) => <AssetViews account={account} project="p" assets={many} open={vi.fn()}/>;
  const view = render(page('a'));
  fireEvent.click(screen.getByText(/项目工作区/));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '演员' } });
  expect(screen.getAllByText(/角色 · 演员/)).toHaveLength(30);
  fireEvent.click(screen.getByText('显示更多结果'));
  expect(screen.getAllByText(/角色 · 演员/)).toHaveLength(60);
  view.rerender(page('b'));
  fireEvent.click(screen.getByText(/项目工作区/));
  expect(screen.queryByText(/角色 · 演员/)).toBeNull();
});

it('uses the same duplicate numbers and review blockers as the pinned cards and lock list',()=>{
  const extra={...assets[2],id:'z',type:'video',name:'回望'};
  const blocked:BoardCheck[]=[{...checks[0],videos:[
    {id:'v',reviewed:false,blocked:'placeholder'},
    {id:'z',reviewed:false,blocked:'missing'},
  ]}];
  const entries=workspaceSearchIndex(indexViews('p',[extra,...assets]).index.values(),{scripts,checks:blocked});
  expect(searchWorkspace(entries,'待复核')).toHaveLength(0);
  expect(searchWorkspace(entries,'暂不可复核')).toHaveLength(2);
  expect(searchWorkspace(entries,'示意片 同名 1/2').map(row=>row.item.asset.id)).toEqual(['v']);
  expect(searchWorkspace(entries,'缺少视频 同名 2/2').map(row=>row.item.asset.id)).toEqual(['z']);
  expect(searchWorkspace(entries,'第3场 回望 同名')).toHaveLength(2);
});
