import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, screen, render } from '@testing-library/react';
import sharp from 'sharp';
import { webcrypto } from 'node:crypto';
import { trialPackage } from '@/lib/trial-handoff';
import { trials, type Trial } from '@/lib/trial-scenes';
import { boardArt, targets } from '@/lib/trial-art';
import { checkHandoff } from '@/lib/handoff-check';
import { TrialPackages } from '@/components/project/trial-packages';

const raster = async ({ svg }: ReturnType<typeof boardArt>) => sharp(Buffer.from(svg)).webp().toBuffer();
afterEach(() => {
  vi.unstubAllGlobals();
});
it.each(Object.keys(trials) as Trial[])('opens %s as a standard three-board project', async (id) => {
  vi.stubGlobal('crypto', webcrypto);
  const scene = trials[id];
  const { index, files } = await checkHandoff(await trialPackage(id, raster));
  expect(index.title).toContain(scene.title);
  expect(index.synopsis).toContain(scene.check);
  expect(index.synopsis).toContain(scene.ratio);
  expect(index.synopsis).toContain('示意');
  expect(index.shots.map((s) => s.description)).toEqual(scene.shots);
  expect(index.shots.map((s) => s.action)).toEqual(targets[id]);
  expect(index.shots.map((s) => s.duration)).toEqual([3, 4, 3]);
  expect(index.media.map((s) => s.shot)).toEqual([1, 2, 3]);
  expect(index.media.every((s) => s.kind === 'storyboard' && s.state === 'ready')).toBe(true);
  expect(files.size).toBe(3);
  for (const bytes of files.values()) {
    const meta = await sharp(bytes).metadata();
    const [w, h] = scene.ratio.split(':').map(Number);
    expect(meta.format).toBe('webp');
    expect(meta.width! * h).toBe(meta.height! * w);
    expect(meta.exif).toBeUndefined();
  }
});
it('rejects unsupported images or duplicate renders', async () => {
  vi.stubGlobal('crypto', webcrypto);
  await expect(trialPackage('drama', async () => new Uint8Array(5))).rejects.toThrow();
  const same = await raster(boardArt('drama', 0));
  await expect(trialPackage('drama', async () => same)).rejects.toThrow();
});
it('only accepts built-in scenes and shot numbers', async () => {
  expect(() => boardArt('comic', 1.5)).toThrow();
  expect(() => boardArt('comic', 3)).toThrow();
  await expect(trialPackage('other' as Trial, raster)).rejects.toThrow();
});
it('clears checkmarks on scene switch and never previews on selection', () => {
  const preview = vi.fn();
  render(<TrialPackages disabled={false} preview={preview} preparing={vi.fn()} />);
  fireEvent.click(screen.getByText(/试用示范工程/));
  fireEvent.click(screen.getAllByRole('checkbox')[0]);
  expect(screen.getByText(/人工检查 1\/3/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('示范场景'), { target: { value: 'campaign' } });
  expect(screen.getByText(/人工检查 0\/3/)).toBeTruthy();
  expect(screen.getAllByRole('checkbox').every((el) => !(el as HTMLInputElement).checked)).toBe(true);
  expect(preview).not.toHaveBeenCalled();
});
it('prevents replacing a pending upload with an example', () => {
  render(<TrialPackages disabled preview={vi.fn()} preparing={vi.fn()} />);
  fireEvent.click(screen.getByText(/试用示范工程/));
  expect(screen.getByText('预览导入此示范')).toBeDisabled();
  expect(screen.getByLabelText('示范场景')).toBeDisabled();
});
