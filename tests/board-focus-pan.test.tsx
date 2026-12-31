import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BoardFocus } from '@/components/project/board-focus';

const proto = HTMLDialogElement.prototype;
const original = Object.getOwnPropertyDescriptor(proto, 'showModal');
afterEach(() => {
  if (original) Object.defineProperty(proto, 'showModal', original);
  else Reflect.deleteProperty(proto, 'showModal');
  cleanup();
  vi.restoreAllMocks();
});

it('allows moving the image without adding regions, then resumes drawing the selected kind', () => {
  Object.defineProperty(proto, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.open = true; } });
  const save = vi.fn();
  render(<BoardFocus project="film" board={{ id: 'one', shotNumber: 8, mediaUrls: ['/frame'] }}
    editable onSave={save} />);
  const button = (name: string) => screen.getByRole('button', { name });
  fireEvent.click(button('焦点区域 · 0'));
  const image = screen.getByAltText('标注原图');
  Object.defineProperties(image, { naturalWidth: { value: 600 }, naturalHeight: { value: 320 } });
  fireEvent.load(image);
  const plane = image.parentElement!;
  const capture = vi.fn();
  plane.setPointerCapture = capture;
  const move = button('移动画面');
  fireEvent.click(move);
  expect(move.getAttribute('aria-pressed')).toBe('true');
  expect(button('修改').getAttribute('aria-pressed')).toBe('false');
  expect((button('添加居中框') as HTMLButtonElement).disabled).toBe(true);
  const down = () => fireEvent.pointerDown(plane, { pointerId: 7, pointerType: 'touch', button: 0, isPrimary: true });
  down();
  expect(capture).not.toHaveBeenCalled();
  fireEvent.click(button('修改'));
  expect(move.getAttribute('aria-pressed')).toBe('false');
  expect(button('修改').getAttribute('aria-pressed')).toBe('true');
  down();
  expect(capture).toHaveBeenCalledWith(7);
  fireEvent.pointerCancel(plane, { pointerId: 7 });
  expect((button('保存区域') as HTMLButtonElement).disabled).toBe(true);
  expect(save).not.toHaveBeenCalled();
});
