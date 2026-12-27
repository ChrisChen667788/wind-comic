import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import {
  maxManifestBytes,
  projectManifestFormat,
  type FileRecord,
  type ManifestRow,
  previewManifest,
} from '@/lib/portable-manifest';
import { compareManifests, readManifest } from '@/lib/manifest-diff';
import { ManifestComparison } from '@/components/project/manifest-comparison';

const sha = (s: string) => s.repeat(64);
const file = (id: string): FileRecord => ({ state: 'ready', bytes: 42, sha256: sha(id) });
const row = (id: string, files: FileRecord[] = [file('a')], shot = 1): ManifestRow => ({
  asset: sha(id),
  kind: 'video',
  files,
  shot,
});
const first = {
  format: projectManifestFormat,
  version: 2,
  scope: sha('e'),
  assets: [row('1')],
  captions: { count: 2, text: sha('3'), timing: sha('4') },
};
const oldFormat = { format: projectManifestFormat, version: 1, assets: first.assets };
const revised = { ...first, captions: { ...first.captions, text: sha('6') } };
const changed = (files: FileRecord[], next: FileRecord[]) =>
  compareManifests({ ...first, assets: [row('1', files)] }, { ...first, assets: [row('1', next)] });
const local = (data: unknown) => new File([JSON.stringify(data)], 'private-name.json');
const input = (which: string, file: File) =>
  fireEvent.change(screen.getByLabelText('选择' + which + '清单'), { target: { files: [file] } });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('ignores inventory sorting and separates subtitle edits, shot renumbering and actual media changes', () => {
  const results = compareManifests(
    { ...first, assets: [row('3'), row('2'), row('1')] },
    { ...revised, assets: [row('1', undefined, 2), row('3'), row('4')] },
  );
  expect(results.counts).toMatchObject({ added: 1, removed: 1, moved: 1, same: 2, changed: 0 });
  expect(results.captions).toEqual({ before: 2, after: 2, textChanged: true, timingChanged: false });
  expect(results.rows[0]).toMatchObject({ before: { shot: 1, row: 3 }, after: { shot: 2, row: 1 } });
  expect(JSON.stringify(results)).not.toMatch(/[a-f0-9]{64}/);
});
it('handles duplicate content, extra files, attachment ordering and same-size replacements separately', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(file);
  expect(changed([a, a, b], [b, a, a]).rows[0].flags).toEqual(['order']);
  expect(changed([a, a, b], [a, b, b]).rows[0].flags).toEqual(['changed']);
  expect(changed([a, b], [c, a, b]).rows[0].flags).toEqual(['references']);
  expect(changed([a, b], [a]).rows[0].flags).toEqual(['references']);
  expect(changed([a], [b, c]).counts).toMatchObject({ changed: 1, references: 1 });
  expect(changed([], []).counts).toMatchObject({ same: 0, noFiles: 1 });
});
it('does not report identical media or claim a replacement when an unavailable slot could explain it', () => {
  const missing = { state: 'unavailable' } as const;
  const ext = { state: 'external' } as const;
  expect(changed([missing], [missing]).rows[0].flags).toEqual(['unknown']);
  expect(changed([file('a')], [ext]).counts).toMatchObject({
    unknown: 1,
    same: 0,
    availability: 1,
    changed: 0,
  });
  expect(changed([ext], [file('b')]).counts).toMatchObject({ availability: 1, changed: 0 });
  expect(changed([missing, file('a')], [missing, file('b')]).counts).toMatchObject({
    unknown: 1,
    changed: 0,
  });
  expect(changed([file('b'), file('a')], [missing, file('c')]).counts).toMatchObject({
    unknown: 1,
    changed: 1,
  });
});
it('supports v1 comparisons while making project and caption limitations explicit', () => {
  expect(compareManifests(first, oldFormat)).toMatchObject({
    legacy: true,
    captions: null,
    counts: { same: 1 },
  });
  expect(compareManifests(oldFormat, oldFormat).captions).toBeNull();
  expect(() => compareManifests(oldFormat, { ...oldFormat, assets: [row('2')] })).toThrow(/共同素材/);
  expect(() => compareManifests(first, { ...first, scope: sha('c') })).toThrow(/签名环境/);
  expect(compareManifests(first, { ...first, captions: null }).captions).toBeNull();
});
it.each([
  { ...first, scope: 'no' },
  { ...first, captions: { ...first.captions, source: 'private' } },
  { ...first, captions: { ...first.captions, count: 10001 } },
  { ...first, assets: [row('1'), row('1')] },
  { ...oldFormat, scope: sha('a') },
  { ...first, assets: [{ ...row('4'), kind: '<b>' }] },
])('strictly validates both inputs %#', async (bad) => {
  expect(previewManifest(bad).status).toBe('invalid');
  expect(() => compareManifests(bad, first)).toThrow();
  expect(() => compareManifests(first, bad)).toThrow();
});
it('blocks large and unsupported files before processing', async () => {
  const text = vi.fn();
  await expect(readManifest({ size: maxManifestBytes + 1, text } as unknown as File)).rejects.toThrow(
    /4 MiB/,
  );
  expect(text).not.toHaveBeenCalled();
  await expect(readManifest(local({ ...first, version: 42 }))).rejects.toThrow(/暂不支持/);
  await expect(readManifest(new File(['bad'], 'x.json'))).rejects.toThrow(/JSON/);
});
it('compares locally, swaps revisions, filters and clears stale output on invalid input', async () => {
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  render(<ManifestComparison close={() => {}} />);
  input('旧', local(first));
  input('新', local({ ...revised, assets: [row('1'), row('b', undefined, 2)] }));
  await screen.findByText(/文字有变化/);
  expect(screen.getByText(/新　镜头视频/, { normalizer: (s) => s })).toHaveTextContent('镜头 2');
  fireEvent.click(screen.getByText('交换新旧'));
  expect(screen.getByText(/旧　镜头视频/, { normalizer: (s) => s })).toHaveTextContent('镜头 2');
  fireEvent.change(screen.getByLabelText('筛选变化'), { target: { value: 'same' } });
  expect(screen.getByText(/旧　镜头视频/, { normalizer: (s) => s })).toHaveTextContent('镜头 1');
  input('旧', local({ version: 1 }));
  await screen.findByRole('alert');
  expect(screen.queryByText('下载完整报告')).toBeNull();
  expect(network).not.toHaveBeenCalled();
});
it('labels per-shot voice changes and keeps their shot number in a mixed-version comparison', async () => {
  const voice = { ...row('1', undefined, 7), kind: 'shot-audio' };
  render(<ManifestComparison close={() => {}} />);
  input('旧', local({ ...oldFormat, assets: [{ ...voice, files: [{ state: 'unavailable' }] }] }));
  input('新', local({ ...first, assets: [voice] }));
  expect(await screen.findByText(/旧　逐镜配音/, { normalizer: (s) => s })).toHaveTextContent('镜头 7');
  expect(screen.getByText(/新　逐镜配音/, { normalizer: (s) => s })).toHaveTextContent('镜头 7');
});
it('ignores late file reads after replacement and after clearing either selection', async () => {
  let finish!: (data: string) => void;
  const slow = Object.assign(local(first), {
    text: () =>
      new Promise<string>((r) => {
        finish = r;
      }),
  });
  render(<ManifestComparison close={() => {}} />);
  input('旧', local(first));
  input('新', slow);
  input('新', local(revised));
  await screen.findByText(/文字有变化/);
  await act(async () => {
    finish(JSON.stringify(first));
  });
  expect(screen.getByText(/文字有变化/)).toBeVisible();
  input('新', slow);
  fireEvent.click(screen.getByText('清空选择'));
  await act(async () => {
    finish(JSON.stringify(first));
  });
  expect(screen.getAllByText('尚未选择')).toHaveLength(2);
  expect(screen.queryByText('下载完整报告')).toBeNull();
});

it('discards the addition filter when the two files switch places', async () => {
  render(<ManifestComparison close={() => {}} />);
  input('旧', local(first));
  input('新', local({ ...first, assets: [row('1'), row('2')] }));
  const select = await screen.findByLabelText('筛选变化');
  fireEvent.change(select, { target: { value: 'added' } });
  expect(select).toHaveValue('added');
  fireEvent.click(screen.getByText('交换新旧'));
  expect(screen.getByLabelText('筛选变化')).toHaveValue('attention');
  expect(screen.getByRole('listitem')).toHaveTextContent('移除');
});
it('matches the full inventory limit independently of entry order', () => {
  const assets = Array.from({ length: 10000 }, (_, i) => ({
    ...row('1'),
    asset: i.toString(16).padStart(64, '0'),
  }));
  const compared = compareManifests({ ...first, assets }, { ...first, assets: [...assets].reverse() });
  expect(compared.counts).toMatchObject({ same: 10000, added: 0, removed: 0, changed: 0 });
  expect(compared.rows.length).toBe(10000);
});
