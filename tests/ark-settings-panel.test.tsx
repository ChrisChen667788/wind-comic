import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ArkSettingsPanel } from '@/app/dashboard/health/ark-settings';
vi.mock('@/lib/auth', () => ({ getToken: () => 'test' }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it('submits the selected address, then clears the password after saving', async () => {
  const base = 'https://example.org/api/v3';
  const transport = vi.fn().mockResolvedValueOnce(Response.json({ choices: [base] }))
    .mockResolvedValueOnce(Response.json({ status: 'saved' }))
    .mockResolvedValueOnce(Response.json({ choices: [base], active: base }));
  vi.stubGlobal('fetch', transport);
  render(<ArkSettingsPanel />);
  const input = await screen.findByLabelText('新密钥') as HTMLInputElement;
  expect(input.type).toBe('password');
  fireEvent.change(input, { target: { value: 'temporary-sample' } });
  fireEvent.click(screen.getByText('验证并保存'));
  await screen.findByText('配置已保存，新任务生效');
  expect(JSON.parse(transport.mock.calls[1][1].body)).toEqual({ action: 'save', key: 'temporary-sample', base });
  expect(input.value).toBe('');
  expect(document.body.textContent).not.toContain('temporary-sample');
});
