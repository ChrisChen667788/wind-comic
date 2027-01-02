// @vitest-environment jsdom
import { useState } from 'react';
import { it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, screen, cleanup, waitFor } from '@testing-library/react';
import { ShotInspector } from '@/components/project/shot-inspector';
import { FrameInspectModal } from '@/components/project/frame-inspect-modal';
import { useFocusTrap } from '@/hooks/use-focus-trap';
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function Shots() {
  const [view, go] = useState('');
  return (
    <>
      <button onClick={() => go('preview')}>打开镜头 7</button>
      {view === 'preview' && (
        <ShotInspector
          shot={{ shotNumber: 7 }}
          frameClass="aspect-video"
          onClose={() => go('')}
          onCinema={() => {}}
          onWorkshop={() => {}}
          onFrameInspect={() => go('frames')}
        />
      )}
      {view === 'frames' && <FrameInspectModal projectId="demo" shotNumber={7} onClose={() => go('')} />}
    </>
  );
}
it('从镜头检查器进入逐帧批注再关闭，焦点回到原镜头；输入法 Esc 不关闭', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ frames: [], fps: 24, failedFrames: [], durationS: 5 })),
  );
  render(<Shots />);
  const opener = screen.getByText('打开镜头 7');
  opener.focus();
  fireEvent.click(opener);
  const first = screen.getByLabelText('关闭检查器');
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
  expect(document.activeElement?.textContent).toMatch(/九宫格/);
  fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
  expect(document.activeElement).toBe(first);
  fireEvent.click(screen.getByText(/逐帧检视 · 找到坏/));
  const modal = screen.getByRole('dialog');
  expect(modal.getAttribute('aria-label')).toContain('7');
  await waitFor(() => expect(modal.contains(document.activeElement)).toBe(true));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape', isComposing: true });
  expect(screen.getByRole('dialog')).toBe(modal);
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(opener);
});
function Dialog() {
  const ref = useFocusTrap<HTMLDivElement>(true);
  return (
    <div role="dialog" tabIndex={-1} ref={ref}>
      <button disabled>已禁用</button>
      <fieldset disabled>
        <button>只读区域</button>
      </fieldset>
      <div hidden>
        <button>隐藏</button>
      </div>
      <details>
        <summary>批注</summary>
        <button>内部</button>
      </details>
      <button>确认</button>
      <div style={{ display: 'none' }}>
        <input />
      </div>
    </div>
  );
}
it('折叠标题在 Tab 路径上，禁用和隐藏的子控件不截获焦点', () => {
  render(<Dialog />);
  const summary = screen.getByText('批注');
  expect(document.activeElement).toBe(summary);
  fireEvent.keyDown(summary, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(screen.getByText('确认'));
  fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
  expect(document.activeElement).toBe(summary);
});
it('异步重绘后焦点在页面空白处，下一次 Tab 仍留在对话框', () => {
  render(<Dialog />);
  screen.getByText('批注').blur();
  fireEvent.keyDown(document.body, { key: 'Tab' });
  expect(document.activeElement).toBe(screen.getByText('批注'));
});
