import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ComicPanelsPage from '@/app/dashboard/comic/page';

vi.mock('@/components/ui/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function chooseFile() {
  const input = document.querySelector<HTMLInputElement>('input[accept="image/*"]')!;
  fireEvent.change(input, { target: { files: [new File(['test'], 'page.png', {type: 'image/png'})] } });
}
const response = (url: string) => Response.json({ url });

it('keeps the latest selected page if an earlier upload finishes last', async () => {
  let finish!: (value: Response) => void;
  const first = new Promise<Response>(resolve => { finish = resolve; });
  vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(first).mockResolvedValueOnce(response('/new.png')));
  render(<ComicPanelsPage />);
  chooseFile();
  chooseFile();
  expect((await screen.findByAltText('comic')).getAttribute('src')).toBe('/new.png');
  await act(async () => { finish(response('/old.png')); });
  expect(screen.getByAltText('comic').getAttribute('src')).toBe('/new.png');
});

it('allows keeping boundaries and bubbles before replacing the page by file or URL', async () => {
  const upload = vi.fn().mockResolvedValueOnce(response('/original.png')).mockResolvedValueOnce(response('/other.png'));
  vi.stubGlobal('fetch', upload);
  const confirm = vi.spyOn(window,'confirm').mockReturnValue(false);
  render(<ComicPanelsPage />);
  chooseFile();
  const img = await screen.findByAltText('comic');
  Object.defineProperties(img,{naturalWidth:{value:600},naturalHeight:{value:240}});
  fireEvent.load(img);
  fireEvent.click(screen.getByText('应用网格'));
  const bubble = screen.getByLabelText(/第 1 格气泡/);
  fireEvent.change(bubble, {target:{value:'保留原气泡'}});
  chooseFile();
  fireEvent.click(screen.getByText('用 URL'));
  const link = screen.getByPlaceholderText('https://...');
  fireEvent.change(link,{target:{value:'https://example.invalid/next.png'}});
  fireEvent.keyDown(link,{key:'Enter'});
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(upload).toHaveBeenCalledTimes(1);
  expect((screen.getByLabelText(/第 1 格气泡/) as HTMLTextAreaElement).value).toBe('保留原气泡');
  confirm.mockReturnValueOnce(true);
  await act(async () => chooseFile());
  expect(screen.getByAltText('comic').getAttribute('src')).toBe('/other.png');
  expect(screen.queryByLabelText(/第 1 格气泡/)).toBeNull();
});

it('does not discard a bubble added during an accepted replacement', async () => {
  let finish!: (value: Response) => void;
  const next = new Promise<Response>(resolve => { finish = resolve; });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response('/first.png')).mockReturnValueOnce(next));
  vi.spyOn(window,'confirm').mockReturnValue(true);
  render(<ComicPanelsPage />);
  chooseFile();
  const img = await screen.findByAltText('comic');
  Object.defineProperties(img,{naturalWidth:{value:500},naturalHeight:{value:220}});
  fireEvent.load(img);
  fireEvent.click(screen.getByText('应用网格'));
  chooseFile();
  fireEvent.change(screen.getByLabelText(/第 1 格气泡/), {target:{value:'新编辑'}});
  await act(async () => finish(response('/next.png')));
  expect(screen.getByAltText('comic').getAttribute('src')).toBe('/first.png');
  expect((screen.getByLabelText(/第 1 格气泡/) as HTMLTextAreaElement).value).toBe('新编辑');
});
