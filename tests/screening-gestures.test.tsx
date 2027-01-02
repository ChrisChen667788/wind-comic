// @vitest-environment jsdom
import { it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ScreeningView } from '@/components/project/ScreeningView';
import { appendMark, screenTime, swipeDirection } from '@/lib/screening-gestures';
const point = { x: 120, y: 20, id: 10, time: 1 };
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('横滑只切一镜，纵滚、取消、对角滑、微移、第二根手指与长按均忽略', () => {
  const to = { ...point, x: 61, time: 401 };
  expect(swipeDirection(point, to)).toBe(1);
  expect(swipeDirection(point, { ...to, x: 999 })).toBe(-1);
  expect(swipeDirection(null, to)).toBe(0);
  for (const detail of [
    { x: 119 },
    { id: 9 },
    { y: 74 },
    { y: 300 },
    { x: NaN },
    { time: 899 },
    { time: -20 },
  ])
    expect(swipeDirection(point, { ...to, ...detail })).toBe(0);
});
it('标记精确到毫秒，重复位置不堆叠，另一镜同时间独立', () => {
  const first = appendMark([], 0, 62.5032);
  expect(screenTime(first[0].ms)).toBe('01:02.503');
  expect(appendMark(first, 0, 62.5034)).toBe(first);
  expect(appendMark(first, 1, 62.503)).toHaveLength(2);
  expect(appendMark(first, -1, 2)).toBe(first);
  expect(appendMark(first, 0, NaN)).toBe(first);
});
const ticket = {
  episode: 2,
  expires: '2030-01-01',
  clips: [
    { shot: 7, version: 4, video: 'YQ==' },
    { shot: 9, version: 3, video: 'Yg==' },
  ],
};
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
function ready(time: number) {
  const video = document.querySelector('video')!;
  Object.defineProperties(video, { readyState: { value: 2 }, duration: { value: 8 } });
  fireEvent.loadedMetadata(video);
  video.currentTime = time;
  return video;
}
it('单一播放器按镜号定位，暂停后记录，撤销只影响最后加入的标记', () => {
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  render(<ScreeningView screening={ticket} />);
  expect(document.querySelectorAll('video')).toHaveLength(1);
  expect((screen.getByRole('button', { name: '上一镜' }) as HTMLButtonElement).disabled).toBe(true);
  const first = ready(2.25);
  click('标记此处');
  expect(pause).toHaveBeenCalledOnce();
  first.currentTime = 4;
  click('下一镜');
  expect(document.querySelectorAll('video')).toHaveLength(1);
  ready(1.75);
  click('标记此处');
  expect((screen.getByRole('button', { name: '下一镜' }) as HTMLButtonElement).disabled).toBe(true);
  click('撤销上个标记');
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: /镜头 7 .*定位/ }));
  const player = document.querySelector('video')!;
  Object.defineProperties(player, { duration: { value: 8 } });
  fireEvent.loadedMetadata(player);
  expect(player.currentTime).toBe(2.25);
  expect(player.getAttribute('aria-label')).toBe('镜头 7');
});
it('切换邀请清空标记，不跨人、不提交到外部；无镜头时禁用播放', () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const result = render(<ScreeningView screening={ticket} />);
  ready(1.5);
  click('标记此处');
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  result.rerender(<ScreeningView screening={{ ...ticket, episode: 4 }} />);
  expect(screen.queryByRole('listitem')).toBeNull();
  result.rerender(<ScreeningView screening={{ ...ticket, clips: [] }} />);
  expect(document.querySelector('video')).toBeNull();
});
