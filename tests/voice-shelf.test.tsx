import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { VoiceShelf } from '@/components/project/voice-shelf';
import { VOICE_CATALOG } from '@/lib/character-studio';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const [a, b] = VOICE_CATALOG;
const props = { projectId: 'test', characters: ['旁白', '李长安'] };
const open = () => fireEvent.click(screen.getByRole('button', { name: /角色音色分配表/ }));
const sheet = {
  revision: 'r1',
  edit: true,
  spend: false,
  rows: [
    { speaker: '旁白', automatic: b.id, fixed: false, uses: [{ shot: 1, scene: 1, language: 'zh' }] },
    { speaker: '李长安', automatic: a.id, fixed: true, uses: [{ shot: 2, scene: 3, language: 'ja' }] },
  ],
};
const select = async () => (await screen.findByLabelText('李长安的音色')) as HTMLSelectElement;
it('uses server assignments, shows scene and language, saves one speaker and keeps absent roles', async () => {
  const read = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const { revision, overrides } = JSON.parse(String(init.body));
      return Response.json({ ok: true, revision: revision + '2', overrides });
    }
    return Response.json({ sheet, overrides: { 暂时退场: 'old' } });
  });
  vi.stubGlobal('fetch', read);
  render(<VoiceShelf {...props} />);
  expect(read).not.toHaveBeenCalled();
  open();
  const el = await select();
  expect(el.value).toBe(a.id);
  expect(screen.getByText(/第 3 场 · 第 2 镜/).textContent).toContain('日本語');
  expect(screen.queryByRole('button', { name: '试听' })).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
  fireEvent.change(el, { target: { value: b.id } });
  fireEvent.click(screen.getByText('保存音色'));
  await screen.findByText(/已保存，下次/);
  expect(read).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(read.mock.calls[1][1]?.body))).toEqual({
    revision: 'r1',
    overrides: { 暂时退场: 'old', 李长安: b.id },
  });
  fireEvent.click(screen.getByText('恢复已定音色'));
  expect(el.value).toBe(a.id);
  fireEvent.click(screen.getByText('撤销改动'));
  expect(el.value).toBe(b.id);
});

it('leaves custom voices selected, never exposes spend controls to a viewer and drops the old project on navigation', async () => {
  const call = vi.fn(async (url: string) =>
    url.includes('/test/')
      ? Response.json({ overrides: { 李长安: 'retired' }, sheet: { ...sheet, edit: false } })
      : Response.json({ message: '无权读取' }, { status: 403 }),
  );
  vi.stubGlobal('fetch', call);
  const view = render(<VoiceShelf {...props} />);
  open();
  const el = await select();
  expect(el.value).toBe('retired');
  expect(el.disabled).toBe(true);
  expect(screen.queryByText('保存音色')).toBeNull();
  expect(screen.queryByText('试听')).toBeNull();
  expect(screen.queryByText('克隆音色')).toBeNull();
  view.rerender(<VoiceShelf {...props} projectId="other" />);
  open();
  await screen.findByText('无权读取');
  expect(screen.queryByText('李长安')).toBeNull();
});

it('does not overwrite another writer after a conflict or lose the unsaved selection on a read failure', async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ sheet, overrides: {} }))
    .mockResolvedValueOnce(Response.json({ message: '音色分配冲突' }, { status: 409 }))
    .mockRejectedValueOnce(new Error('offline'));
  vi.stubGlobal('fetch', call);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<VoiceShelf {...props} />);
  open();
  const el = await select();
  fireEvent.change(el, { target: { value: b.id } });
  const save = screen.getByText('保存音色') as HTMLButtonElement;
  fireEvent.click(save);
  await screen.findByText('音色分配冲突');
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByText('重新读取'));
  await waitFor(() => expect(screen.getByText(/未能读取分配表/)).toBeTruthy());
  expect(el.value).toBe(b.id);
  expect(save.disabled).toBe(true);
  expect(call).toHaveBeenCalledTimes(3);
});
