import { it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, screen, cleanup } from '@testing-library/react';
import { StoryboardDensity, BoardText, storyboardScriptMap } from '@/components/project/storyboard-density';
import type { ScriptShot } from '@/types/agents';

const line = {shotNumber:7,dialogue:'小满：请再等一下。',characters:['小满'],action:'转身',emotion:'焦急'};
const text = '镜头说明'.repeat(50);
function board(nums = [2,7,18]) {
  return <StoryboardDensity numbers={nums}>
    {(mode,current)=>nums.map(n=><div key={n} data-shot={n}>
      <button>选择{n}</button>
      {!!(current===n) && <BoardText mode={mode} text={text} shot={n===7 ? line : undefined}/>}
    </div>)}
  </StoryboardDensity>;
}

afterEach(()=>{ cleanup();vi.restoreAllMocks(); });

it('uses shot numbers before legacy indexes and keeps gaps empty', () => {
  const map = storyboardScriptMap([line,{dialogue:'旧对白'},{...line,shotNumber:2}] as ScriptShot[]);
  expect(map.get(7)).toBe(line);
  expect(map.get(2)?.dialogue).toBe(line.dialogue);
  expect(map.has(1)).toBe(false);
  expect(storyboardScriptMap([{dialogue:'旧对白'} as ScriptShot]).get(1)?.dialogue).toBe('旧对白');
});
it('retains the focused shot and exposes the uncut line, then action and emotion', () => {
  render(board());
  fireEvent.focus(screen.getByText('选择7'));
  expect(screen.getByText('第 7 镜')).toBeTruthy();
  expect(screen.getByText(text.slice(0,60))).toBeTruthy();
  fireEvent.click(screen.getByText('对白详览'));
  expect(screen.getByText(text)).toBeTruthy();
  expect(screen.getByText(line.dialogue)).toBeTruthy();
  expect(screen.queryByText(/转身/)).toBeNull();
  fireEvent.click(screen.getByText('逐镜评审'));
  expect(screen.getByText(/转身/)).toBeTruthy();
  expect(screen.getByText(/焦急/)).toBeTruthy();
  fireEvent.click(screen.getByText('小图总览'));
  expect(screen.getByText('第 7 镜')).toBeTruthy();
});
it('moves to the next available number, survives a deleted shot and handles empty projects', () => {
  const {rerender,container} = render(board());
  const scroll = vi.fn();
  Object.defineProperty(container.querySelector('[data-shot="7"]'),'scrollIntoView',{value:scroll});
  fireEvent.click(screen.getByText('下一镜'));
  expect(scroll).toHaveBeenCalledOnce();
  expect(screen.getByText('第 7 镜')).toBeTruthy();
  rerender(board([18]));
  expect(screen.getByText('第 18 镜')).toBeTruthy();
  expect((screen.getByText('上一镜') as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByText('下一镜') as HTMLButtonElement).disabled).toBe(true);
  rerender(board([]));
  expect(screen.getByText(/还没有分镜/)).toBeTruthy();
});
it('distinguishes a silent shot from missing script data', () => {
  const {rerender} = render(<BoardText mode="lines" shot={{...line,dialogue:' '}} text="" />);
  expect(screen.getByText('本镜无对白')).toBeTruthy();
  rerender(<BoardText mode="lines" text="" />);
  expect(screen.getByText('未找到对应剧本')).toBeTruthy();
});
it('retains the viewport offset across column count changes', () => {
  const {container} = render(board());
  const shot = container.querySelector<HTMLElement>('[data-shot="7"]')!;
  const scroll=vi.spyOn(window,'scrollBy').mockImplementation(()=>{});
  vi.spyOn(shot,'getBoundingClientRect').mockImplementation(() => ({
    top:shot.parentElement?.dataset.boardMode === 'grid' ? 210 : 480, bottom:620,
  } as DOMRect));
  fireEvent.click(screen.getByText('对白详览'));
  expect(screen.getByText('第 7 镜')).toBeTruthy();
  expect(scroll).toHaveBeenCalledWith({top:270,behavior:'instant'});
});

it('keeps the current shot across incremental loading, deletion and reappearance', () => {
  const { rerender } = render(board([7,18]));
  rerender(board([2,7,18]));
  expect(screen.getByText('第 7 镜')).toBeTruthy();
  fireEvent.click(screen.getByText('选择18'));
  rerender(board([2,7]));
  expect(screen.getByText('第 2 镜')).toBeTruthy();
  rerender(board([2,7,18]));
  expect(screen.getByText('第 2 镜')).toBeTruthy();
});

it('shows unnumbered legacy cards without navigating to an invalid shot', () => {
  const { rerender } = render(board([2,0,-1]));
  expect(screen.getByText('选择0')).toBeTruthy();
  expect((screen.getByText('下一镜') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText('选择0'));
  expect(screen.getByText('第 2 镜')).toBeTruthy();
  rerender(board([0]));
  expect(screen.getByText('选择0')).toBeTruthy();
  expect(screen.getByText('暂无有效镜号')).toBeTruthy();
  expect((screen.getByText('下一镜') as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByText('上一镜') as HTMLButtonElement).disabled).toBe(true);
});
