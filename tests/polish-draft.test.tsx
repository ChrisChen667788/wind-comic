import { afterEach, it, vi, expect } from 'vitest';
import { cleanup, render, fireEvent, screen, act } from '@testing-library/react';
import { draftConflict, parseDraft, draftLifetime, polishDraftKey } from '@/lib/polish-draft';
import PolishDraftRecovery from '@/components/polish/PolishDraftRecovery';

const original = { assetId: 'a', revision: 'a'.repeat(64), text: '旧原文' };
const changed = { ...original, revision: 'b'.repeat(64), text: '新原文' };
const local = { ...original, text: '本地记录', at: Date.now() };
const key = polishDraftKey('r', 'p');
const props = {
  reader: 'r',
  projectId: 'p',
  current: original,
  text: original.text,
  assemble: String,
  restore: vi.fn(),
  disabled: false,
};
function response(current = changed, readerId = 'r') {
  return {
    ok: true,
    json: async () => [
      { name: 'script-en', id: 'translation', readerId },
      { name: 'script-original', id: 'backup', readerId },
      { readerId, id: current.assetId, scriptRevision: current.revision, data: current.text },
    ],
  };
}
const checkbox = () => screen.getByLabelText(/本标签页暂存原文/) as HTMLInputElement;
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  sessionStorage.clear();
  props.restore.mockClear();
});
it('isolates readers and project delimiters and retains the asset identity', () => {
  expect(polishDraftKey('a:b', 'c')).not.toEqual(polishDraftKey('a', 'b:c'));
  expect(polishDraftKey('s', 'p')).not.toEqual(key);
  expect(draftConflict(local, { ...original, assetId: 'another' })).toBe(true);
  expect(draftConflict(local, changed)).toBe(true);
  expect(draftConflict(local, original)).toBe(false);
});
it('rejects corrupt, excessive, future and expired copies', () => {
  for (const value of [
    '{',
    null,
    'null',
    ...[
      { revision: 'bad' },
      { assetId: null },
      { text: ' ' },
      { text: 'x'.repeat(32001) },
      { at: local.at + 1 },
      { at: local.at - draftLifetime },
    ].map((x) => JSON.stringify({ ...local, ...x })),
  ])
    expect(parseDraft(value, local.at)).toBeNull();
  expect(parseDraft(JSON.stringify(local), local.at + draftLifetime - 1)).toEqual(local);
});
it('does not read a different account and only starts writing after explicit opt-in', () => {
  sessionStorage.setItem(polishDraftKey('s', 'p'), JSON.stringify(local));
  const v = render(<PolishDraftRecovery {...props} />);
  expect(screen.queryByText('另存暂存稿')).toBeNull();
  expect(sessionStorage.getItem(key)).toBeNull();
  fireEvent.click(checkbox());
  v.rerender(<PolishDraftRecovery {...props} text={local.text} />);
  v.rerender(<PolishDraftRecovery {...props} text="" />);
  expect(parseDraft(sessionStorage.getItem(key))?.text).toBe(local.text);
  v.unmount();
  const r = render(<PolishDraftRecovery {...props} />);
  expect(checkbox().checked).toBe(false);
  expect(props.restore).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('恢复到编辑区'));
  expect(props.restore).toHaveBeenCalledWith(local.text);
  r.rerender(<PolishDraftRecovery {...props} text="另一份改动" />);
  expect((screen.getByText('恢复到编辑区') as HTMLButtonElement).disabled).toBe(true);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  fireEvent.click(screen.getByText('清除暂存'));
  expect(sessionStorage.getItem(key)).toBeNull();
  expect(sessionStorage.getItem(polishDraftKey('s', 'p'))).not.toBeNull();
});
it('checks a different remote revision on reconnect and freezes the local copy', async () => {
  const read = vi.fn(async () => response());
  vi.stubGlobal('fetch', read);
  const v = render(<PolishDraftRecovery {...props} />);
  fireEvent.click(checkbox());
  fireEvent(window, new Event('offline'));
  v.rerender(<PolishDraftRecovery {...props} text={local.text} />);
  const old = sessionStorage.getItem(key);
  fireEvent(window, new Event('online'));
  await screen.findByRole('alert');
  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith('/api/assets?projectId=p&type=script', { cache: 'no-store' });
  expect(checkbox().checked).toBe(false);
  v.rerender(<PolishDraftRecovery {...props} text="不同内容" />);
  expect(sessionStorage.getItem(key)).toBe(old);
  expect((screen.getByText('恢复到编辑区') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByText('对比服务器与暂存'));
  expect(screen.getByText('服务器原文')).toBeTruthy();
  expect(screen.getByText('本页暂存')).toBeTruthy();
  expect(props.restore).not.toHaveBeenCalled();
});
it('keeps a download on read failure and suppresses cross-account display after reconnect', async () => {
  sessionStorage.setItem(key, JSON.stringify(local));
  vi.stubGlobal(
    'fetch',
    vi.fn().mockRejectedValueOnce(Error()).mockResolvedValueOnce(response(changed, 's')),
  );
  render(<PolishDraftRecovery {...props} />);
  fireEvent.click(screen.getByText('核对服务器'));
  await screen.findByText(/暂时无法核对/);
  expect(screen.getByText('另存暂存稿')).toBeTruthy();
  fireEvent.click(screen.getByText('核对服务器'));
  await screen.findByText(/账号或剧本已更换/);
  expect(screen.queryByText('另存暂存稿')).toBeNull();
  expect(sessionStorage.getItem(key)).not.toBeNull();
});
it('expires in an open tab and disables autosave', () => {
  vi.useFakeTimers();
  vi.setSystemTime(local.at);
  sessionStorage.setItem(key, JSON.stringify(local));
  render(<PolishDraftRecovery {...props} text={local.text} />);
  fireEvent.click(checkbox());
  act(() => vi.advanceTimersByTime(draftLifetime));
  expect(checkbox().checked).toBe(false);
  expect(sessionStorage.getItem(key)).toBeNull();
  expect(screen.queryByText('另存暂存稿')).toBeNull();
});
it('does not discard the previous copy if storage is full', () => {
  sessionStorage.setItem(key, JSON.stringify(local));
  const v = render(<PolishDraftRecovery {...props} text={local.text} />);
  const store = sessionStorage;
  const setItem = vi.fn(() => {
    throw new DOMException('Storage full', 'QuotaExceededError');
  });
  vi.stubGlobal('sessionStorage', { getItem: store.getItem.bind(store), setItem });
  fireEvent.click(checkbox());
  v.rerender(<PolishDraftRecovery {...props} text="新内容" />);
  expect(setItem).toHaveBeenCalledOnce();
  expect(screen.getByText(/暂存失败/)).toBeTruthy();
  expect(checkbox().checked).toBe(false);
  expect(parseDraft(sessionStorage.getItem(key))).toEqual(local);
});
it('provides both texts without a quadratic comparison for a large script', () => {
  const long = { ...local, text: '长行\n'.repeat(3100) };
  sessionStorage.setItem(key, JSON.stringify(long));
  render(<PolishDraftRecovery {...props} current={{ ...original, text: long.text + '末句' }} />);
  fireEvent.click(screen.getByText('对比服务器与暂存'));
  expect((screen.getByLabelText('服务器原文') as HTMLTextAreaElement).value).toBe(long.text + '末句');
  expect((screen.getByLabelText('本页暂存') as HTMLTextAreaElement).value).toBe(long.text);
});

it('keeps the offline copy intact while waiting for a newer remote revision', async () => {
  let finish!: (value: ReturnType<typeof response>) => void;
  vi.stubGlobal(
    'fetch',
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const v = render(<PolishDraftRecovery {...props} />);
  fireEvent.click(checkbox());
  fireEvent(window, new Event('offline'));
  v.rerender(<PolishDraftRecovery {...props} text="离线完成的版本" />);
  fireEvent(window, new Event('online'));
  const saved = sessionStorage.getItem(key);
  v.rerender(<PolishDraftRecovery {...props} text="联网后误粘贴的片段" />);
  expect(parseDraft(saved)?.text).toBe('离线完成的版本');
  expect(sessionStorage.getItem(key)).toEqual(saved);
  await act(async () => finish(response()));
  expect(screen.getByRole('alert').textContent).toContain('服务器版本已变化');
  expect(sessionStorage.getItem(key)).toEqual(saved);
  expect(checkbox().checked).toBe(false);
});

it.each([401, 403, 404])('hides the previous draft after access is lost (%i)', async (status) => {
  sessionStorage.setItem(key, JSON.stringify(local));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status }));
  render(<PolishDraftRecovery {...props} />);
  fireEvent.click(screen.getByText('对比服务器与暂存'));
  await act(async () => {
    fireEvent(window, new Event('online'));
  });
  expect(screen.queryByText('另存暂存稿')).toBeNull();
  expect(screen.queryByText('恢复到编辑区')).toBeNull();
  expect(screen.queryByText('本页暂存')).toBeNull();
  expect(checkbox().disabled).toBe(true);
  expect(sessionStorage.getItem(key)).toBe(JSON.stringify(local));
});

it('resumes writing only after the server confirms the same revision', async () => {
  let finish!: (value: ReturnType<typeof response>) => void;
  vi.stubGlobal(
    'fetch',
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const v = render(<PolishDraftRecovery {...props} />);
  fireEvent.click(checkbox());
  fireEvent(window, new Event('offline'));
  v.rerender(<PolishDraftRecovery {...props} text="断网时的台词" />);
  fireEvent(window, new Event('online'));
  v.rerender(<PolishDraftRecovery {...props} text="核对期间的台词" />);
  expect(parseDraft(sessionStorage.getItem(key))?.text).toBe('断网时的台词');
  await act(async () => finish(response(original)));
  expect(checkbox().disabled).toBe(false);
  expect(checkbox().checked).toBe(true);
  expect(parseDraft(sessionStorage.getItem(key))?.text).toBe('核对期间的台词');
});
