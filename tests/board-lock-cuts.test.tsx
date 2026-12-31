import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BoardLocks, ClipDecision } from '@/components/project/board-lock';
import { isVideoUrl, type BoardCheck } from '@/lib/board-lock';

afterEach(cleanup);

it('separates missing footage and animatics from playable cuts that still need a decision', () => {
  const check: BoardCheck = {
    board:'image', number:3, state:'locked', version:1, revision:'latest',
    videos:[
      {id:'animatic',reviewed:false,blocked:'placeholder'},
      {id:'offline',reviewed:false,blocked:'missing'},
      {id:'real',reviewed:true},
    ],
  };
  const shared={project:'one',editable:true,onSaved:vi.fn()};
  render(<>
    <BoardLocks {...shared} checks={[check]} images={new Map()} openVideo={vi.fn()} />
    <ClipDecision {...shared} check={check} video="animatic" playable />
  </>);
  fireEvent.click(screen.getByText(/分镜锁定清单/));
  expect(screen.getByText(/0 条视频待复核/).textContent).toContain('2 条暂不可复核');
  expect(screen.getByText('视频 1 · 示意片')).toBeTruthy();
  expect(screen.getByText('视频 2 · 缺少视频')).toBeTruthy();
  expect(screen.queryByRole('button',{name:/复核通过/})).toBeNull();
  fireEvent.click(screen.getByLabelText('只看有待复核视频的镜头'));
  expect(screen.getByRole('status').textContent).toContain('当前没有待复核的视频');
  expect(screen.queryByText('视频 1 · 示意片')).toBeNull();
});

it('recognizes a still image before trusting a video-related host name or a signed link', () => {
  expect(isVideoUrl('https://video.example.invalid/thumb.PNG?next=movie.mp4')).toBe(false);
  expect(isVideoUrl('/api/serve-file?key=take%2Fthumb.webp')).toBe(false);
  expect(isVideoUrl('https://video.example.invalid/take.mp4?preview=thumb.png')).toBe(true);
  expect(isVideoUrl('/api/serve-file?key=take%2Fcut.mp4')).toBe(true);
});

it('checks the decoded media path before a signed URL, filename hint or video host', () => {
  expect(isVideoUrl('https://video.example.invalid/poster%2Epng?next=take.mp4')).toBe(false);
  expect(isVideoUrl('https://media.example.invalid/narration.MP3?download=take.mp4')).toBe(false);
  expect(isVideoUrl('/api/serve-file?key=preview.pdf')).toBe(false);
  expect(isVideoUrl('https://cdn.example.invalid/cut?poster=a.png')).toBe(true);
  expect(isVideoUrl('data:video/mp4;base64,AAAA')).toBe(false);
  expect(isVideoUrl('blob:https://video.example.invalid/clip.mp4')).toBe(false);
  expect(isVideoUrl('https://example.invalid/broken%XX.mp4')).toBe(false);
});

it('handles wrapped media in the same order as serve-file, without visiting the source', () => {
  const video = encodeURIComponent('https://media.example.invalid/scene.mp4?poster=cover.png');
  const image = encodeURIComponent('https://media.example.invalid/cover%2Ewebp?name=scene.mp4');
  expect(isVideoUrl('/api/serve-file?proxy=' + video)).toBe(true);
  expect(isVideoUrl('/api/serve-file?proxy=' + image + '&path=cut.mp4')).toBe(false);
  expect(isVideoUrl('/api/serve-file?key=poster.avif&proxy=' + video)).toBe(false);
  expect(isVideoUrl('/api/serve-file?key=' + 'a'.repeat(64) + '&proxy=' + image)).toBe(true);
  expect(isVideoUrl('/api/serve-file?path=%2Ftmp%2Fcut.mov&sig=example')).toBe(true);
  expect(isVideoUrl('/api/serve-file?path=poster.webp&file=cut.mp4')).toBe(false);
  expect(isVideoUrl('/api/serve-file?proxy=not-a-url')).toBe(false);
});
