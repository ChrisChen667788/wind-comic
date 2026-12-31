import { cleanup, render, screen, within, fireEvent, act, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Sidebar } from '@/components/sidebar';

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard/templates',
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/components/auth-provider', () => ({ useAuth: () => ({ user: null }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function viewport(wide: boolean) {
  const media = Object.assign(new EventTarget(), { matches: wide });
  vi.stubGlobal('matchMedia', () => media);
  return (next: boolean) => act(() => {
    media.matches = next;
    media.dispatchEvent(new Event('change'));
  });
}

it('opens one mobile navigation, then returns focus and keeps the editor mounted', async () => {
  viewport(false);
  render(<><Sidebar /><textarea defaultValue="草稿" /></>);
  const editor = screen.getByRole('textbox');
  const trigger = screen.getByRole('button', { name: '展开侧边栏' });
  expect(screen.queryByRole('navigation')).toBeNull();
  trigger.focus();
  fireEvent.click(trigger);
  const panel = await screen.findByRole('dialog');
  expect(within(panel).getByRole('link', { name: '模板市场' }).getAttribute('aria-current')).toBe('page');
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(screen.getByRole('textbox')).toBe(editor);
});

it('releases modal navigation on resize and preserves the desktop collapse button', async () => {
  const resize = viewport(false);
  render(<Sidebar />);
  fireEvent.click(screen.getByRole('button', { name: '展开侧边栏' }));
  await screen.findByRole('dialog');
  resize(true);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getAllByRole('navigation')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '收起侧边栏' }));
  expect(screen.getByRole('button', { name: '展开侧边栏' })).toBeTruthy();
  resize(false);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('navigation')).toBeNull();
});
