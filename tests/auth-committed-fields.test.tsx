import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AuthPage from '@/app/auth/page';

const calls = vi.hoisted(() => ({
  login: vi.fn(async () => { throw new Error('Offline test'); }),
  register: vi.fn(async () => { throw new Error('Offline test'); }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/auth-provider', () => ({ useAuth: () => calls }));
vi.mock('@/components/site-header', () => ({ SiteHeader: () => null }));
vi.mock('@/components/ui/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each(['login', 'register'] as const)('uses the visible %s fields even when autofill sent no change event', async mode => {
  const { container } = render(<AuthPage />);
  if (mode === 'register') fireEvent.click(screen.getByRole('button', { name: '立即注册' }));
  const form = container.querySelector('form')!;
  const input = (type: string) => form.querySelector<HTMLInputElement>(`input[type="${type}"]`)!;
  const address = 'fixture@example.invalid';
  const typed = '  form fixture  ';
  // Browser restoration and some autofill flows update the DOM before React observes an input event.
  input('email').value = address;
  input('password').value = typed;
  if (mode === 'register') input('text').value = '测试导演';
  expect(form.checkValidity()).toBe(true);
  fireEvent.submit(form);
  await waitFor(() => expect(calls[mode]).toHaveBeenCalledTimes(1));
  const args = mode === 'register' ? [address, typed, '测试导演'] : [address, typed];
  expect(calls[mode]).toHaveBeenCalledWith(...args);
  expect(input('email').value).toBe(address);
  expect(input('password').value).toBe(typed);
  expect(form.querySelector('input[type="password"][name]')).toBeNull();
});
