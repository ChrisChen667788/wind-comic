import { it, expect } from 'vitest';
import sharp from 'sharp';
import { screeningMark, screeningMarkPng } from '@/lib/screening-mark';

it('separates per-project labels from per-invite labels without sending either original id', () => {
  const a = screeningMark('project-a', 'one'),
    b = screeningMark('project-a', 'two'),
    c = screeningMark('project-b', 'one');
  expect(a.split('/')[0]).toBe(b.split('/')[0]);
  expect(a).not.toBe(b);
  expect(a.split('/')[0]).not.toBe(c.split('/')[0]);
  expect(a).toMatch(/^WC-[0-9]{8}\/[0-9]{4}$/);
});
it('renders separate project and UTC expiry rows without system fonts', async () => {
  const code = screeningMark('project-a', 'one');
  const until = '2031-12-30T23:59:00.000Z';
  const render = async (id: string, expiry: string) =>
    sharp(await screeningMarkPng(id, expiry))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
  const base = await render(code, until);
  const other = await render(screeningMark('project-a', 'two'), until);
  const later = await render(code, '2031-12-31T00:01:00.000Z');
  expect(base.info).toMatchObject({ width: 172, height: 36, channels: 4 });
  const middle = 172 * 18 * 4;
  expect(base.data.subarray(0, middle).equals(later.data.subarray(0, middle))).toBe(true);
  expect(base.data.subarray(middle).equals(later.data.subarray(middle))).toBe(false);
  expect(base.data.subarray(0, middle).equals(other.data.subarray(0, middle))).toBe(false);
  expect(base.data.subarray(middle).equals(other.data.subarray(middle))).toBe(true);
  await expect(screeningMarkPng('private name', until)).rejects.toThrow();
  await expect(screeningMarkPng(code, 'invalid')).rejects.toThrow();
});
