// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, act } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ShotThumbnail } from '@/components/project/shot-thumbnail';

function grid(count: number, rev = 'v1') {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <button key={i} aria-label={'镜' + i}>
          <ShotThumbnail
            className="w-full aspect-video"
            alt={'镜' + i}
            src={'/api/frames/' + rev + '/' + i}
          />
        </button>
      ))}
    </>
  );
}
function setup() {
  vi.useFakeTimers();
  const watching = new Set<Element>();
  const disconnected = vi.fn();
  const observers: IntersectionObserverCallback[] = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(readonly callback: IntersectionObserverCallback) {
        observers.push(callback);
      }
      observe = (target: Element) => watching.add(target);
      unobserve = (target: Element) => watching.delete(target);
      disconnect = disconnected;
    },
  );
  const show = (target: Element, visible = true) =>
    act(() =>
      observers[0](
        [{ target, isIntersecting: visible } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      ),
    );
  return { watching, show, disconnected, observers };
}
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it('服务端首屏不预取整部片子的图片或把签名地址渲染进占位', () => {
  const html = renderToStaticMarkup(grid(1000));
  expect(html).not.toContain('/api/frames/');
  expect(html.match(/data-waiting-thumbnail/g)).toHaveLength(1000);
});
it('共享一份观察器，按进入视口顺序请求，离开后保留，列表顺序不变', () => {
  const { watching, show, observers, disconnected } = setup();
  const { container, unmount } = render(grid(100));
  expect(observers).toHaveLength(1);
  expect(watching.size).toBe(100);
  const nodes = Array.from(watching);
  show(nodes[50], false);
  expect(container.querySelector('img')).toBeNull();
  show(nodes[50]);
  show(nodes[0]);
  act(() => vi.advanceTimersByTime(100));
  show(nodes[50], false);
  expect(watching.size).toBe(98);
  expect(Array.from(container.querySelectorAll('img')).map((i) => i.alt)).toEqual(['镜0', '镜50']);
  unmount();
  expect(watching.size).toBe(0);
  expect(disconnected).toHaveBeenCalledOnce();
});
it('键盘焦点立即加载，换图后保留焦点，离屏旧回调不能加载新链接', () => {
  const { watching, show } = setup();
  const { rerender, container } = render(grid(3));
  const old = Array.from(watching)[0];
  const button = screen.getByRole('button', { name: '镜2' });
  act(() => button.focus());
  expect(container.querySelector('img')?.src).toContain('/v1/2');
  rerender(grid(3, 'v2'));
  show(old);
  expect(document.activeElement).toBe(button);
  expect(container.querySelectorAll('img')).toHaveLength(1);
  expect(container.querySelector('img')?.src).toContain('/v2/2');
});
it('不支持观察器的浏览器回退到原生延迟加载', () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  const { container } = render(grid(2));
  expect(container.querySelectorAll('img[loading=lazy]')).toHaveLength(2);
});

it('长跳转中一闪而过的镜头不发请求，离开和卸载会取消待办', () => {
  const { watching, show } = setup();
  const { container, unmount } = render(grid(50));
  const nodes = Array.from(watching);
  for (const n of nodes) show(n);
  act(() => vi.advanceTimersByTime(50));
  document.dispatchEvent(new Event('scroll'));
  act(() => vi.advanceTimersByTime(60));
  expect(container.querySelector('img')).toBeNull();
  for (const n of nodes.slice(0, -1)) show(n, false);
  act(() => vi.advanceTimersByTime(105));
  expect(container.querySelectorAll('img')).toHaveLength(1);
  expect(container.querySelector('img')?.alt).toBe('镜49');
  show(nodes[0]);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});
