import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PronunciationPanel } from '@/components/project/PronunciationPanel';

const sheet = {
  entries: [{ word: '单县', reading: '善县', region: '山东', example: '去单县' }],
  lines: [{ shotNumber: 7, text: '明天去单县。' }],
  edit: true,
  revision: 'r1',
};
const reload = () => fireEvent.click(screen.getByText('重新读取'));
const read = () => screen.getByLabelText('朗读写法') as HTMLInputElement;
async function dirtyPanel() {
  const request = vi.fn().mockResolvedValueOnce(Response.json(sheet));
  vi.stubGlobal('fetch', request);
  render(<PronunciationPanel projectId="example" />);
  reload();
  fireEvent.change(await screen.findByLabelText('朗读写法'), { target: { value: '草稿' } });
  expect(screen.getByText('明天去草稿。')).toBeTruthy();
  return request;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

for (const action of ['重新读取', '保存词典']) {
  for (const status of [401, 403, 404]) {
    it(
      action + ' hides dialogue, latest server copy and draft on ' + status + ' even with a non-JSON body',
      async () => {
        const request = await dirtyPanel();
        if (action === '重新读取') {
          request.mockResolvedValueOnce(
            Response.json({ ...sheet, revision: 'r2', entries: [{ ...sheet.entries[0], reading: '新版' }] }),
          );
          reload();
          await screen.findByText(/单县 → 新版/);
        }
        request.mockResolvedValueOnce(new Response('denied', { status }));
        fireEvent.click(screen.getByText(action));
        await screen.findByRole('alert');
        expect(screen.queryByText('明天去单县。')).toBeNull();
        expect(screen.queryByText(/明天去草稿|单县 → 新版/)).toBeNull();
        expect(screen.queryByLabelText('朗读写法')).toBeNull();
        expect(screen.queryByText('保存词典')).toBeNull();
        request.mockResolvedValueOnce(Response.json({ ...sheet, edit: false }));
        reload();
        await screen.findByText('只读');
        expect(read().value).toBe('善县');
        expect(screen.queryByText('保存词典')).toBeNull();
      },
    );
  }
}
it('locks a dirty draft after downgrade even when keeping it for comparison', async () => {
  const request = await dirtyPanel();
  request.mockResolvedValueOnce(Response.json({ ...sheet, edit: false }));
  reload();
  fireEvent.click(await screen.findByText('保留草稿'));
  expect(read().value).toBe('草稿');
  expect(read().matches(':disabled')).toBe(true);
  expect(screen.queryByText('保存词典')).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});
it('keeps editable readings when the project service is temporarily unavailable', async () => {
  const request = await dirtyPanel();
  request.mockResolvedValueOnce(new Response('offline', { status: 503 }));
  reload();
  await screen.findByRole('alert');
  await waitFor(() => expect(read().matches(':disabled')).toBe(false));
  expect(read().value).toBe('草稿');
  expect(screen.getByText('明天去单县。')).toBeTruthy();
});
