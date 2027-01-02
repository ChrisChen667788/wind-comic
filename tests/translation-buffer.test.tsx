// @vitest-environment jsdom
import { afterEach, beforeEach, it, vi, expect } from 'vitest';
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react';
import { LocalizePanel } from '@/components/project/localize-panel';
import { parseTranslationBuffer, translationKey } from '@/lib/translation-buffer';

vi.mock('@/components/project/address-terms-panel', () => ({ AddressTermsPanel: () => null }));
const scope = 'a'.repeat(64),
  revision = 'b'.repeat(64);
const line = {
  shot: 1,
  field: 'dialogue',
  key: 'a:dialogue',
  source: '渡口',
  current: '渡口',
  target: 'Pier',
  issue: '',
};
const edition = { source:'d'.repeat(64), id: 'one', lang: 'en', active: false, legacy: false, created: '2026-01-01', lines: [line] };
const recent = { revision, draftScope: scope, masterAvailable: true, editions: [edition] };
const key = translationKey({ scope, lang: 'en', line: line.key, edition: 'one' });
const read = () => parseTranslationBuffer(sessionStorage.getItem(key));
const fetcher = vi.fn();
beforeEach(() => {
  fetcher.mockReset().mockImplementation(() => Promise.resolve(Response.json(recent)));
  vi.stubGlobal('fetch', fetcher);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});
async function open() {
  const result = render(<LocalizePanel projectId="demo" />);
  fireEvent.click(await screen.findByText('编辑译句'));
  return result;
}
const type = (text: string) => fireEvent.change(screen.getByLabelText('译句 1'), { target: { value: text } });
function event(name: string) {
  act(() => {
    window.dispatchEvent(new Event(name));
  });
}
function onlyReads() {
  expect(
    fetcher.mock.calls.every(
      ([url, opt]) =>
        url === '/api/projects/demo/localize' && (opt.method ?? 'GET') === 'GET' && opt.cache === 'no-store',
    ),
  ).toBe(true);
}
it('默认不存任何正文，主动暂存只保存译句。按语种、账号、版本、行隔离并拒绝过期或损坏的记录', async () => {
  await open();
  type('Pier at night');
  expect(sessionStorage.length).toBe(0);
  fireEvent.click(screen.getByText('开启本页暂存'));
  const copy = read()!;
  expect(copy.segments).toEqual(['Pier at night']);
  expect(sessionStorage.getItem(key)).not.toContain('渡口');
  for (const change of [{ scope: 'another' }, { lang: 'ja' }, { edition: 'two' }, { line: 'b' }]) {
    expect(
      sessionStorage.getItem(
        translationKey({ scope, lang: 'en', line: line.key, edition: 'one', ...change }),
      ),
    ).toBeNull();
  }
  for (const patch of [
    { at: 0 },
    { at: Date.now() + 999999 },
    { segments: ['x'.repeat(4097)] },
    { segments: Array(13).fill('y') },
    { before: [1] },
  ]) {
    expect(parseTranslationBuffer(JSON.stringify({ ...copy, ...patch }))).toBeNull();
  }
  expect(parseTranslationBuffer('{')).toBeNull();
  fireEvent.click(screen.getByText('清除译句暂存'));
  expect(read()).toBeNull();
  expect(screen.getByDisplayValue('Pier at night')).toBeTruthy();
  onlyReads();
});
it('重连时继续输入仍保留核对前原稿，对比最新译句，不自动生成或提交', async () => {
  const view = await open();
  type('Starting text');
  fireEvent.click(screen.getByText('开启本页暂存'));
  event('offline');
  type('Offline');
  let finish!: (v: Response) => void;
  fetcher.mockReturnValueOnce(
    new Promise<Response>((r) => {
      finish = r;
    }),
  );
  event('online');
  type('still typing');
  type('final edit');
  expect(read()?.before).toEqual(['Offline']);
  expect(read()?.segments).toEqual(['final edit']);
  await act(async () =>
    finish(
      Response.json({
        ...recent,
        revision: 'c'.repeat(64),
        editions: [{ ...edition, id: 'next', lines: [{ ...line, target: 'Ferry terminal' }] }, edition],
      }),
    ),
  );
  expect(screen.getByText(/Ferry terminal/)).toBeTruthy();
  expect(screen.getByDisplayValue('final edit')).toBeTruthy();
  expect((screen.getByText('另存为新译稿') as HTMLButtonElement).disabled).toBe(true);
  view.unmount();
  await open();
  expect(screen.getByDisplayValue('Pier')).toBeTruthy();
  fireEvent.click(screen.getByText('放入编辑区'));
  expect(screen.getByDisplayValue('final edit')).toBeTruthy();
  fireEvent.click(screen.getByText('恢复核对前的译句'));
  expect(screen.getByDisplayValue('Offline')).toBeTruthy();
  onlyReads();
});
it.each([401, 403, 404, 200])('撤权或换账号 %s 隐藏本页和全部操作。旧的成功回包不得重开', async (status) => {
  await open();
  type('private draft');
  fireEvent.click(screen.getByText('开启本页暂存'));
  let finish!: (v: Response) => void;
  fetcher
    .mockReturnValueOnce(
      new Promise<Response>((r) => {
        finish = r;
      }),
    )
    .mockResolvedValueOnce(Response.json({ ...recent, draftScope: 'c'.repeat(64) }, { status }));
  event('online');
  event('offline');
  event('online');
  await screen.findByText(/无法确认译稿访问权限/);
  await act(async () => finish(Response.json(recent)));
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByText('编辑译句')).toBeNull();
  expect(screen.queryByText('清除译句暂存')).toBeNull();
  onlyReads();
});
it('暂时断线只允许手工核对，存储不足仍保留输入，恢复后仅手工操作会提交修订', async () => {
  await open();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('quota');
  });
  fireEvent.click(screen.getByText('开启本页暂存'));
  type('My version');
  expect(screen.getByText(/暂存失败/)).toBeTruthy();
  fetcher.mockRejectedValueOnce(new Error('network'));
  event('online');
  fireEvent.click(await screen.findByText('重新核对'));
  await screen.findByText(/已读取服务器版本/);
  onlyReads();
  fireEvent.click(screen.getByText('另存为新译稿'));
  await waitFor(() =>
    expect(fetcher.mock.calls.filter(([, opts]) => opts.method === 'PATCH')).toHaveLength(1),
  );
  expect(fetcher.mock.calls.filter(([, opts]) => opts.method === 'POST')).toHaveLength(0);
});

const day = 24 * 60 * 60 * 1000;
function seed() {
  sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), revision, segments: ['Old copy'], before: ['Earlier'] }));
}
it('暂存满一天时清掉本句的暂存和旧副本，保留输入和其他句子', async () => {
  await open();
  vi.useFakeTimers();
  try {
    type('Winter pier');
    fireEvent.click(screen.getByText('开启本页暂存'));
    act(() => vi.advanceTimersByTime(1200));
    type('Spring pier');
    act(() => vi.advanceTimersByTime(day - 1));
    expect(read()?.segments).toEqual(['Spring pier']);
    const other = translationKey({ scope, lang: 'en', edition: 'one', line: 'other' });
    sessionStorage.setItem(other, 'untouched');
    act(() => vi.advanceTimersByTime(1));
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(sessionStorage.getItem(other)).toBe('untouched');
    expect(screen.getByDisplayValue('Spring pier')).toBeTruthy();
    expect(screen.getByText(/本页暂存已到期/)).toBeTruthy();
    expect(screen.queryByText('清除译句暂存')).toBeNull();
    type('Evening pier');
    expect(sessionStorage.getItem(key)).toBeNull();
    fireEvent.click(screen.getByText('开启本页暂存'));
    expect(read()?.segments).toEqual(['Evening pier']);
    expect(screen.queryByText(/本页暂存已到期/)).toBeNull();
    onlyReads();
  } finally {
    vi.useRealTimers();
  }
});
it('休眠后恢复页面时移除过期正文，不能清掉刚写入的新暂存', async () => {
  seed();
  await open();
  expect(screen.getByText('查看核对前的暂存')).toBeTruthy();
  vi.useFakeTimers();
  try {
    vi.setSystemTime(Date.now() + day + 1);
    const fresh = { at: Date.now(), revision, segments: ['Just saved'] };
    sessionStorage.setItem(key, JSON.stringify(fresh));
    event('pageshow');
    expect(read()).toEqual(fresh);
    expect(screen.queryByText('Old copy')).toBeNull();
    expect(screen.queryByText('Earlier')).toBeNull();
    expect(screen.getByText('Just saved')).toBeTruthy();
    onlyReads();
  } finally {
    vi.useRealTimers();
  }
});
it('后台计时器尚未执行时也不能把过期的译句恢复到编辑区', async () => {
  seed();
  await open();
  vi.useFakeTimers();
  try {
    vi.setSystemTime(Date.now() + day + 1);
    fireEvent.click(screen.getByText('恢复核对前的译句'));
    expect(screen.getByDisplayValue('Pier')).toBeTruthy();
    expect(screen.queryByText('查看核对前的暂存')).toBeNull();
    expect(sessionStorage.getItem(key)).toBeNull();
    onlyReads();
  } finally {
    vi.useRealTimers();
  }
});
