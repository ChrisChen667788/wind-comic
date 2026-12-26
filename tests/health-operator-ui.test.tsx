import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import HealthPage from '@/app/dashboard/health/page';
import { getTranslations } from '@/lib/i18n';

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });
const strings = getTranslations('zh-CN').healthPage;
function mount(admin: boolean) {
  localStorage.setItem('qfmj-locale', 'zh-CN');
  localStorage.setItem('qfmj-token', 'fixture');
  const requests: RequestInit[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (!String(url).includes('/health/providers')) return Response.json({}, { status: 403 });
    requests.push(init ?? {});
    return Response.json({ admin, overall: 'healthy', providers: [
      { id: 'llm', label: 'Example model', status: 'unchecked', kind: 'llm', detail: '' },
    ] });
  });
  render(<HealthPage />);
  return requests;
}
it('shows configured but untested status and hides privileged controls from users', async () => {
  const calls = mount(false);
  await screen.findByText('Example model');
  expect(screen.getByText(getTranslations('zh-CN').providerHealth.unchecked)).toBeTruthy();
  expect(screen.queryByText(strings.overallHealthy)).toBeNull();
  expect(screen.queryByText(strings.liveProbe)).toBeNull();
  expect(screen.queryByTestId('model-radar')).toBeNull();
  expect(calls.map(call => call.method)).toEqual(['GET']);
});
it('cancelling the prompt sends nothing, accepting it sends one confirmed POST', async () => {
  const calls = mount(true);
  const button = await screen.findByText(strings.liveProbe);
  const dialog = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  fireEvent.click(button);
  expect(dialog).toHaveBeenCalledWith(strings.liveConfirm);
  expect(calls.map(call => call.method)).toEqual(['GET']);
  fireEvent.click(button);
  await waitFor(() => expect(calls.map(call => call.method)).toEqual(['GET', 'POST']));
  expect(new Headers(calls[1].headers).get('X-Confirm-Paid-Probes')).toBe('yes');
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
});
