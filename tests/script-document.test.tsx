import { afterEach, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { readDocument, locateDocument, documentLines, placeLabel } from '@/lib/script-document';
import { reviewedScript } from '@/lib/script-intent-server';
import { ScriptDocumentInput } from '@/components/create/script-document-input';
import { ShotSource } from '@/components/project/shot-source';

const raw = '\ufeff场景：夜班车站\r\nソラ：またね。\f\fソラ：またね。\r\n△ 열차 도착\rЮля: До свидания!';
function file(input = raw, name = 'scene.txt') {
  const bytes = new TextEncoder().encode(input);
  return { name, size: bytes.byteLength, arrayBuffer: async () => bytes.buffer } as File;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('retains page-relative positions through blank pages and repeated dialogue without speaking the separator', async () => {
  const draft = await readDocument(file());
  expect(draft.pages).toBe(3);
  const result = reviewedScript(draft.text, 'split', 4);
  if (!result?.ok) throw Error('invalid draft');
  const shots = result.script.shots;
  expect(shots.map((s) => s.scriptSource?.document)).toEqual([
    { page: 1, line: 2, paragraph: 2 },
    { page: 3, line: 5, paragraph: 1 },
    { page: 3, line: 6, paragraph: 2 },
    { page: 3, line: 7, paragraph: 3 },
  ]);
  expect(shots.map((s) => s.dialogue)).toEqual(['またね。', 'またね。', '', 'До свидания!']);
  const changed = structuredClone(result.script);
  changed.shots[1].scriptSource!.document = shots[0].scriptSource!.document;
  expect(result.check(changed)).toContain('原稿出处');
  vi.stubGlobal('crypto', webcrypto);
  await expect(locateDocument(file(raw.replace(/\r\n?/g, '\n')), shots[1].scriptSource!)).resolves.toBe(
    'ソラ：またね。',
  );
  await expect(locateDocument(file(raw + '？'), shots[1].scriptSource!)).rejects.toThrow('版本不同');
  await expect(
    locateDocument(file(), { ...shots[1].scriptSource!, document: { line: 5, paragraph: 1, page: 1 } }),
  ).rejects.toThrow('位置缺失');
});
it('keeps leading and trailing empty pages and ignores equals inside Markdown', async () => {
  const text = '===\r\n 你好，车站！\n ==== \n';
  const fountain = await readDocument(file(text, 'A.FOUNTAIN'));
  expect(fountain.pages).toBe(3);
  expect(fountain.entries[0].place.page).toBe(2);
  const markdown = await readDocument(file(text, 'A.md'));
  expect(markdown.pages).toBeUndefined();
  expect(markdown.entries).toHaveLength(3);
  expect(placeLabel(markdown.entries[1].place)).toBe('第 2 段');
  expect(documentLines('\n\n夜晚\n\n清晨\n').entries[1].place).toEqual({ line: 3, paragraph: 2 });
});
it.each([
  [file('', 'source.docx'), '导出为文本'],
  [file('\f\f'), '没有提取到正文'],
  [file('\u0000abc'), '提取纯文本'],
  [file('%PDF-2.0'), '提取纯文本'],
  [file('a'.repeat(32001)), '32,000'],
  [file('a'.repeat(131073)), '128 KB'],
  [{ ...file(), arrayBuffer: async () => new Uint8Array([0xff, 0xfe]).buffer } as File, '编码'],
  [
    {
      ...file(),
      arrayBuffer: async () => {
        throw Error('private');
      },
    } as File,
    '权限',
  ],
] as const)('returns a safe error for unreadable input %#', async (f, message) => {
  await expect(readDocument(f)).rejects.toThrow(message);
});
it('preserves the current text on failure and rejects a stale or superseded preview', async () => {
  const apply = vi.fn();
  const view = render(<ScriptDocumentInput current="existing" apply={apply} />);
  const choose = (f: File) =>
    fireEvent.change(screen.getByLabelText('选择本地原稿'), { target: { files: [f] } });
  let done!: (b: ArrayBuffer) => void;
  choose({
    ...file(),
    arrayBuffer: () =>
      new Promise<ArrayBuffer>((r) => {
        done = r;
      }),
  } as File);
  choose(file('新版文案，核对后再替换。'));
  await screen.findByText('新版文案，核对后再替换。');
  done(await file().arrayBuffer());
  view.rerender(<ScriptDocumentInput current="edited" apply={apply} />);
  await waitFor(() => expect(screen.getByText('用文稿替换编辑区')).toBeDisabled());
  expect(screen.queryByText('ソラ：またね。')).toBeNull();
  choose(file(''));
  await screen.findByText(/没有提取到正文/);
  expect(screen.queryByText('用文稿替换编辑区')).toBeNull();
  expect(apply).not.toHaveBeenCalled();
  choose(file());
  fireEvent.click(await screen.findByText('用文稿替换编辑区'));
  expect(apply).toHaveBeenCalledExactlyOnceWith((await readDocument(file())).text);
});
it('shows one verified paragraph, clears it on a wrong revision and disallows missing coordinates', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const unit = reviewedScript((await readDocument(file())).text, 'split');
  if (!unit?.ok) throw Error();
  const source = unit.script.shots[1].scriptSource!;
  const view = render(<ShotSource source={source} />);
  expect(screen.getByLabelText('原稿出处')).toHaveTextContent('第 3 页 · 第 1 段');
  const choose = (f: File) =>
    fireEvent.change(screen.getByLabelText('核对本地原稿'), { target: { files: [f] } });
  choose(file());
  await screen.findByText('ソラ：またね。');
  choose(file('wrong version'));
  await screen.findByText(/原稿版本不同/);
  expect(screen.queryByText('ソラ：またね。')).toBeNull();
  view.rerender(<ShotSource source={{ ...source, document: { page: 0, line: 1, paragraph: 2 } }} />);
  expect(screen.getByLabelText('原稿出处')).toHaveTextContent('原稿段落待核对');
  expect(screen.queryByLabelText('核对本地原稿')).toBeNull();
});
