import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { OmniCheck } from '@/app/dashboard/health/omni-check';

vi.mock('@/lib/auth', () => ({ getToken: () => '' }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('requires a separate confirmation and starts only the selected fixed sample', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ model: 'kling-4.0', configured: true, demo: false }))
    .mockResolvedValueOnce(Response.json({ results: [{ provider: 'kling-4.0', ok: true, videoUrl: '/local/clip' }] }));
  vi.stubGlobal('fetch', fetch);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  const { container } = render(<OmniCheck zh />);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /检查本机/ }));
  const start = await screen.findByRole('button', { name: /可能收费/ });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '16:9' } });
  fireEvent.click(start);
  expect(confirm).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][1]?.method).toBe('GET');
  fireEvent.click(start);
  await screen.findByText(/已取回试片/);
  expect(fetch).toHaveBeenCalledTimes(2);
  const post = fetch.mock.calls[1][1]!;
  expect(new Headers(post.headers).get('X-Confirm-Paid-Probes')).toBe('yes');
  expect(JSON.parse(String(post.body))).toEqual({ providers: ['kling-4.0'], idea: expect.stringContaining('paper boat'), aspect: '16:9' });
  expect(container.querySelector('video')?.getAttribute('src')).toBe('/local/clip');
  expect(screen.queryByRole('button', { name: /可能收费/ })).toBeNull();
});

it.each([{ configured: false, demo: false }, { configured: true, demo: true }])('does not offer a paid action under $configured / $demo', async config => {
  const fetch = vi.fn(async () => Response.json({ ...config, model: 'kling-4.0' }));
  vi.stubGlobal('fetch', fetch);
  render(<OmniCheck zh={false}/>);
  fireEvent.click(screen.getByRole('button', { name: /free/ }));
  await screen.findByText(/Legacy gateway/);
  expect(screen.queryByRole('button', { name: /charges/ })).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});
