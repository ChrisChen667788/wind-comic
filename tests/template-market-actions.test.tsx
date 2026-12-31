import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import TemplatesMarketPage from '@/app/dashboard/templates/page';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/components/auth-provider', () => ({ useAuth: () => ({ user: { id: 'reader' } }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); push.mockClear(); });

const template = {
  id: 'current', title: '试拍', elements: [], tags: [], shotCount: 3, style: 'Cinematic',
  quality: 75, useCount: 0, ratingCount: 0, ratingAvg: 0,
};
function mount(post: () => Promise<Response>, favorites: string[] = []) {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, options?: RequestInit) =>
    options?.method === 'POST' ? post() : Response.json({ templates: [template], favoriteIds: favorites })));
  return render(<TemplatesMarketPage />);
}

it('does not open the wrong version when a delayed confirmation arrives after closing the form', async () => {
  let finish!: (r: Response) => void;
  const result = new Promise<Response>(resolve => { finish = resolve; });
  const post = vi.fn(() => result);
  mount(post);
  fireEvent.click(await screen.findByRole('button', { name: '用此模板起片' }));
  fireEvent.change(screen.getByRole('textbox', { name: /创意或剧本/ }), { target: { value: '上一版的创意只属于上一版。' } });
  fireEvent.click(screen.getByRole('button', { name: '预填到创作页' }));
  expect(post).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: '收起参数' }));
  await act(async () => { finish(Response.json({ ok: true })); await result; });
  expect(push).not.toHaveBeenCalled();
});

it('keeps a saved version in favorites when removal is refused', async () => {
  mount(async () => Response.json({}, { status: 403 }), ['current']);
  fireEvent.click(await screen.findByRole('button', { name: '只看收藏' }));
  fireEvent.click(await screen.findByRole('button', { name: '收藏' }));
  expect((await screen.findByRole('alert')).textContent).toContain('收藏');
  expect(screen.getByRole('button', { name: '收藏' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('试拍')).toBeTruthy();
});

it('only confirms a favorite when the server returns the selected state', async () => {
  mount(async () => Response.json({ ok: true, favorited: true }));
  fireEvent.click(await screen.findByRole('button', { name: '收藏' }));
  expect(await screen.findByRole('button', { name: '收藏', pressed: true })).toBeTruthy();
});
