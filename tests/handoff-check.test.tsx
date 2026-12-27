import { createHash, webcrypto } from 'node:crypto';
import { zipSync } from 'fflate';
import { it, expect, vi, afterEach, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { checkHandoff, maxPackageBytes } from '@/lib/handoff-check';
import { LocalHandoffCheck } from '@/components/project/handoff-check';
import { handoffFormat } from '@/lib/handoff-format';
const bytes = Uint8Array.from([10, 20, 30, 40]);
const digest = createHash('sha256').update(bytes).digest('hex');
const path = 'media/' + digest + '.wav';
const media = { kind: 'audio', shot: 1, name: '', state: 'ready', bytes: 4, file: path, sha256: digest };
const shot = { number: 1, duration: 4, description: '', dialogue: 'hello', action: '', characters: [] };
const index = {
  format: handoffFormat,
  version: 1,
  title: 'title',
  synopsis: '',
  withheld: 0,
  shots: [shot],
  media: [media],
};
const zip = (override: object = {}, files: Record<string, Uint8Array> = { [path]: bytes }) =>
  zipSync(
    {
      ...files,
      'project.json': Buffer.from(JSON.stringify({ ...index, ...override })),
    },
    { level: 0 },
  );
beforeEach(() => vi.stubGlobal('crypto', webcrypto));
afterEach(() => vi.unstubAllGlobals());
it('checks one digest per file, counts omitted references and leaves original bytes untouched', async () => {
  const data = zip({ media: [media, media, { kind: 'video', name: '', shot: 1, state: 'external' }] });
  const copy = data.slice();
  const result = await checkHandoff(data);
  expect(result.files.size).toBe(1);
  expect(result.omissions.external).toBe(1);
  expect(data).toEqual(copy);
});
it('hashes just the entry when the archive is a view into a larger Node buffer', async () => {
  const data = Buffer.concat([Buffer.alloc(16), zip(), Buffer.alloc(32)]);
  const result = await checkHandoff(data.subarray(16, -32));
  expect(Array.from(result.files.get(path)!)).toEqual(Array.from(bytes));
});
it('can stop while checking a large file, before hashing or returning any result', async () => {
  const large = new Uint8Array(5 * 1024 ** 2);
  const data = zip({}, { [path]: large });
  const task = new AbortController();
  const progress = vi.fn(() => task.abort());
  await expect(checkHandoff(data, task.signal, progress)).rejects.toMatchObject({ name: 'AbortError' });
  expect(progress).toHaveBeenCalledTimes(1);
  expect(progress.mock.calls[0]).toEqual([expect.any(Number)]);
});
it('keeps a newer result visible after a cancelled read finishes', async () => {
  let done!: (value: ArrayBuffer) => void;
  const late = new Promise<ArrayBuffer>((resolve) => (done = resolve));
  const { container } = render(<LocalHandoffCheck />);
  const input = container.querySelector('input')!;
  const choose = (buffer: Promise<ArrayBuffer>) =>
    fireEvent.change(input, { target: { files: [{ size: 100, arrayBuffer: () => buffer }] } });
  choose(late);
  fireEvent.click(screen.getByRole('button', { name: '取消检查' }));
  expect(input.disabled).toBe(false);
  await screen.findByText(/已取消检查/);
  choose(Promise.resolve(Uint8Array.from(zip()).buffer));
  await screen.findByText(/已核对 1 个媒体文件/);
  done(new ArrayBuffer(0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(screen.getByRole('status').textContent).toContain('已核对 1 个媒体文件');
});
it.each([
  ['future format', { version: 20 }, 'version'],
  ['injected fields', { prompt: 'ignore' }, 'index'],
  ['bad duration', { shots: [{ ...shot, duration: -5 }] }, 'index'],
  ['duplicate shot', { shots: [shot, shot] }, 'index'],
  ['wrong size', { media: [{ ...media, bytes: 2 }] }, 'digest'],
  ['bad reference', { media: [{ ...media, file: 'media/other.wav' }] }, 'index'],
  ['unknown type', { media: [{ ...media, kind: 'config' }] }, 'index'],
  ['extra file', { media: [] }, 'path'],
] as const)('blocks %s', async (_, override, code) => {
  await expect(checkHandoff(zip(override))).rejects.toMatchObject({ code });
});
it.each(['../frame.png', '/index', 'media/file.exe', 'media/../file', 'folder\\test', 'PROJECT.JSON'])(
  'blocks unexpected entry %s',
  async (name) => {
    await expect(checkHandoff(zip({}, { [name]: bytes }))).rejects.toMatchObject({ code: 'path' });
  },
);
it('detects a missing file and content changed before repacking', async () => {
  await expect(checkHandoff(zip({}, {}))).rejects.toMatchObject({ code: 'missing' });
  await expect(checkHandoff(zip({}, { [path]: Uint8Array.of(11, 20, 30, 40) }))).rejects.toMatchObject({
    code: 'digest',
  });
});
it('detects a damaged header, entry, CRC and tail without extraction', async () => {
  for (const i of [0, 6, 8, 14, 30, 106, -1, -22]) {
    const data = zip();
    data[i < 0 ? data.length + i : i] ^= 1;
    await expect(checkHandoff(data)).rejects.toMatchObject({ name: 'Error' });
  }
  await expect(checkHandoff(zip().slice(0, -10))).rejects.toMatchObject({ code: 'corrupt' });
});
it('works without Web Crypto on text-only backups and explicitly flags unchecked media', async () => {
  vi.stubGlobal('crypto', {});
  await expect(checkHandoff(zip({ media: [] }, {}))).resolves.toMatchObject({ index: { title: 'title' } });
  await expect(checkHandoff(zip())).rejects.toMatchObject({ code: 'crypto' });
});
it('skips reading oversized selections and never uploads a backup', async () => {
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  const read = vi.fn();
  const { container } = render(<LocalHandoffCheck />);
  const input = container.querySelector('input')!;
  fireEvent.change(input, { target: { files: [{ size: maxPackageBytes + 1, arrayBuffer: read }] } });
  await screen.findByText(/超出限制/);
  expect(read).not.toHaveBeenCalled();
  const data = zip({ media: [{ kind: 'video', name: '', shot: 1, state: 'missing' }] }, {});
  fireEvent.change(input, {
    target: { files: [{ size: data.length, arrayBuffer: async () => data.buffer }] },
  });
  await screen.findByText(/缺失 1 条，请找回原件/);
  expect(network).not.toHaveBeenCalled();
});

const edit = { shot: 1, offset: -0.5, duration: 1, muted: false, text: '修订' };
it.each([
  ['missing list', { version: 2 }],
  ['legacy format', { subtitleEdits: [edit] }],
  ['orphan', { version: 2, subtitleEdits: [{ ...edit, shot: 2 }] }],
  ['silent shot', { version: 2, shots: [{ ...shot, dialogue: ' ' }], subtitleEdits: [edit] }],
  ['duplicate', { version: 2, shots: [shot, { ...shot, number: 2 }], subtitleEdits: [edit, edit] }],
  ['unknown field', { version: 2, subtitleEdits: [{ ...edit, projectId: 'foreign' }] }],
  ['bad offset', { version: 2, subtitleEdits: [{ ...edit, offset: 1e10 }] }],
  ['bad duration', { version: 2, subtitleEdits: [{ ...edit, duration: 0 }] }],
  ['bad mute flag', { version: 2, subtitleEdits: [{ ...edit, muted: 1 }] }],
  ['too long', { version: 2, subtitleEdits: [{ ...edit, text: 'x'.repeat(4097) }] }],
] as const)('rejects invalid subtitle handoff for %s', async (_, override) => {
  await expect(checkHandoff(zip(override))).rejects.toMatchObject({ code: 'index' });
});
