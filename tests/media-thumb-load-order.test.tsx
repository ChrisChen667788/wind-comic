import { useLayoutEffect, useRef } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { MediaThumb } from '@/components/ui/media-thumb';

afterEach(cleanup);

// A cached failure can arrive after the image is inserted, before passive effects run.
function ImmediateFailure({ src, fail }: { src: string; fail: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (fail) {
      const img = ref.current!.querySelector('img');
      if (!img) throw new Error('Expected the new image to have mounted');
      img.dispatchEvent(new Event('error'));
    }
  }, [src, fail]);
  return (
    <div ref={ref}>
      <MediaThumb src={src} alt="角色预览" note="缩略图失效" />
    </div>
  );
}

it('keeps an immediate error visible and gives a changed source a fresh chance', () => {
  const { container, rerender } = render(<ImmediateFailure src="/one.png" fail />);
  expect(container.querySelector('img')).toBeNull();
  expect(screen.getByText('缩略图失效')).toBeTruthy();
  rerender(<ImmediateFailure src="/two.png" fail={false} />);
  expect(screen.getByAltText('角色预览').getAttribute('src')).toBe('/two.png');
  rerender(<ImmediateFailure src="/three.png" fail />);
  expect(container.querySelector('img')).toBeNull();
  expect(screen.getByText('缩略图失效')).toBeTruthy();
});
