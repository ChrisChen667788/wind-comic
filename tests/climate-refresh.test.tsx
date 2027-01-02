import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ClimatePanel } from '@/components/project/climate-review';
import { emptyObservation } from '@/lib/climate-review';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('refreshes both observation fields and save access when a file changes without a review edit', async () => {
  const left = { shot: 2, ref: 'before', values: { ...emptyObservation(), season: '冬' } };
  const right = { shot: 5, ref: 'steady', values: { ...emptyObservation(), season: '夏' } };
  const reply = (frame: typeof left & { unavailable?: boolean }) =>
    Response.json({ editable: true, revision: 1, boards: [frame, right], history: [] });
  const changed = { ...left, ref: 'after', values: emptyObservation() };
  const request = vi.fn().mockResolvedValueOnce(reply(left)).mockResolvedValueOnce(reply(changed))
    .mockResolvedValueOnce(reply({ ...changed, ref: 'missing', unavailable: true }))
    .mockResolvedValueOnce(reply(left));
  vi.stubGlobal('fetch', request);
  render(<ClimatePanel projectId="test" />);
  fireEvent.click(screen.getByText('季节与光照衔接'));
  const refresh = () => fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  const season = (shot: number) => (screen.getByLabelText('镜头 ' + shot + ' 季节') as HTMLSelectElement).value;
  await screen.findByLabelText('镜头 2 季节');
  expect(season(2)).toBe('冬');
  refresh();
  await waitFor(() => expect(season(2)).toBe(''));
  expect(season(5)).toBe('夏');
  refresh();
  await screen.findByText(/的画面无法核对/);
  expect(screen.queryByText('复核结论')).toBeNull();
  refresh();
  await waitFor(() => expect(season(2)).toBe('冬'));
  expect(screen.queryByText(/的画面无法核对/)).toBeNull();
  expect(request).toHaveBeenCalledTimes(4);
});
