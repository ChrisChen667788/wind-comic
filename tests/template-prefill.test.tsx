import { StrictMode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ToastProvider } from '@/components/ui/toast-provider';
import DashboardCreatePage from '@/app/dashboard/create/page';
import { stageTemplate } from '@/lib/template-inputs';

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), loading: false }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => nav.params,
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/dashboard/create',
}));
vi.mock('@/components/auth-provider', () => ({
  useAuth: () => ({ user: { id: 'me' }, loading: nav.loading }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  nav.loading = false;
  nav.params = new URLSearchParams();
});

function prepare(id: string) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  localStorage.setItem('windcomic.createPrefs.v1', JSON.stringify({ aspect: '1:1' }));
  localStorage.setItem('qfmj-create-mode', 'simple');
  sessionStorage.setItem('qfmj-create-seed', '另一份分镜草稿');
  sessionStorage.setItem('qfmj-create-aspect', '9:16');
  sessionStorage.setItem('qfmj-create-style', 'Cyber Neon');
  nav.params.set('templateDraft', id);
  return <StrictMode><ToastProvider><DashboardCreatePage /></ToastProvider></StrictMode>;
}

it('uses template choices even when mount effects replay, preserving other pending work', () => {
  const idea = '一列穿越沙漠的夜班车，在日出之前离开。';
  const id = stageTemplate('me', { idea, duration: '8s', aspect: '16:9' });
  nav.params.set('idea', '与模板无关的网址内容');
  const { container } = render(prepare(id));
  expect(screen.getByDisplayValue(idea)).toBeTruthy();
  expect(screen.getByTestId('edit-style-picker')).toBeTruthy();
  expect([...container.querySelectorAll('button.cinema-btn-primary')].map(b => b.textContent?.trim())).toContain('16:9');
  expect(localStorage.getItem('qfmj-create-mode')).toBe('simple');
});

it('never imports or consumes an unrelated script while authorizing or after an expired transfer', () => {
  nav.loading = true;
  const view = render(prepare('expired'));
  expect(screen.queryByDisplayValue('另一份分镜草稿')).toBeNull();
  nav.loading = false;
  view.rerender(<StrictMode><ToastProvider><DashboardCreatePage /></ToastProvider></StrictMode>);
  expect(screen.getByText(/模板参数已失效/)).toBeTruthy();
  expect(sessionStorage.getItem('qfmj-create-seed')).toBe('另一份分镜草稿');
  expect(sessionStorage.getItem('qfmj-create-aspect')).toBe('9:16');
  expect(sessionStorage.getItem('qfmj-create-style')).toBe('Cyber Neon');
});
