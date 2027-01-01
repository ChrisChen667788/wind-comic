// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BatchRecovery } from '@/app/dashboard/jobs/batch-recovery';

vi.mock('@/lib/auth', () => ({ getToken: () => null }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ids = ['a', 'b', 'c'];
function mount() {
  const preview = {
    estimatedCny: 10, unknown: 1,
    rows: ids.map((id, i) => ({
      id, projectId: 'show/' + i, group: i === 2 ? 'review' : 'ready',
      estimate: [2.25, 7.75, null][i], reason: i === 2 ? '请单独核对' : '可恢复',
    })),
  };
  const call = vi.fn().mockResolvedValueOnce(Response.json(preview))
    .mockResolvedValueOnce(new Response(null, { status: 400 }));
  vi.stubGlobal('fetch', call);
  vi.stubGlobal('confirm', vi.fn(() => true));
  render(<BatchRecovery ids={ids} refresh={async () => {}} />);
  fireEvent.click(screen.getByText('预览本页任务'));
  return { call, preview };
}

it('shows only eligible checkboxes, updates the amount and cannot submit an empty selection', async () => {
  const { call } = mount();
  const choices = await screen.findAllByRole('checkbox');
  expect(choices).toHaveLength(2);
  expect(screen.getAllByRole('link')[0].getAttribute('href')).toBe('/projects/show%2F0');
  fireEvent.click(choices[0]);
  expect(screen.getByText(/已选 1 项.*¥7.75/)).toBeTruthy();
  fireEvent.click(choices[1]);
  expect(screen.getByText('恢复 0 项').hasAttribute('disabled')).toBe(true);
  expect(call).toHaveBeenCalledTimes(1);
});

it('confirms the selected price and never retries a refused subset as the full batch', async () => {
  const { call, preview } = mount();
  fireEvent.click((await screen.findAllByRole('checkbox'))[1]);
  fireEvent.click(screen.getByText('恢复 1 项'));
  await waitFor(() => expect(screen.queryByRole('checkbox')).toBeNull());
  expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('¥2.25'));
  expect(JSON.parse(call.mock.calls[1][1].body)).toEqual({
    action: 'resume_selected', ids, preview, selected: ['a'], confirmed: true,
  });
  expect(call).toHaveBeenCalledTimes(2);
});
