import { afterEach, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { VideoProfilePanel } from '@/components/project/video-profile-panel';
import { describeCandidate, videoProfile } from '@/lib/video-profile-server';
import { profileType } from '@/lib/video-profile';
import { markH3Unavailable } from '@/lib/h3-availability';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});
const describe = (id: string, subject = false) =>
  describeCandidate({ id, maxDurationSec: 10 }, subject).candidate;
const row = (data: unknown) => ({ type: profileType, data });

it('reads the saved candidate order, aspect, range and rate after the gallery configuration changes', () => {
  vi.stubEnv('SEEDANCE_ARK_MODEL', 'doubao-seedance-2-5-260628');
  vi.stubEnv('SEEDANCE_ARK_RESOLUTION', '1080P');
  const old = videoProfile([describe('seedance-ark'), describe('other')], 3, false, '9:16');
  old.checkedAt = '2020-01-01T00:00:00Z';
  vi.stubEnv('SEEDANCE_ARK_MODEL', 'doubao-seedance-2-0-mini-260615');
  vi.stubEnv('SEEDANCE_ARK_RESOLUTION', '720p');
  const next = videoProfile([describe('seedance-ark', true)], 8, true, '16:9');
  render(<VideoProfilePanel assets={[row(JSON.parse(JSON.stringify(old))), row(next), row(null)]} />);
  expect(screen.getByText(/2-0-mini/)).toBeTruthy();
  expect(screen.getByText(/¥23 /)).toBeTruthy();
  expect(screen.getByText(/含角色参考/)).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: old.run } });
  expect(screen.getByText(/2-5-260628/)).toBeTruthy();
  expect(screen.getByText(/¥77 /)).toBeTruthy();
  expect(screen.getByText(/每镜目标 3 秒 · 9:16/)).toBeTruthy();
  expect(screen.getByText(/4–30 秒/)).toBeTruthy();
  expect(screen.getByText('跟随首帧')).toBeTruthy();
  expect(screen.getByText('未知')).toBeTruthy();
  expect(screen.queryByText(/¥23 /)).toBeNull();
});

it('never presents an unsupported combination as a list price or leaks a private identifier', () => {
  vi.stubEnv('SEEDANCE_ARK_MODEL', 'doubao-seedance-2-5-flash-261115');
  vi.stubEnv('SEEDANCE_ARK_RESOLUTION', 'private-resolution');
  const mismatch = describe('seedance-ark');
  expect(mismatch.selected).toBeNull();
  expect(mismatch.price).toBeUndefined();
  vi.stubEnv('SEEDANCE_ARK_MODEL', 'private-alias');
  vi.stubEnv('MINIMAX_VIDEO_MODEL', 'MiniMax-H3-private');
  const candidates = ['seedance-ark', 'minimax-video', 'private-plugin'].map((id) => describe(id));
  expect(candidates.every((p) => p.model === null && p.price === undefined)).toBe(true);
  expect(JSON.stringify([candidates, mismatch])).not.toContain('private');
});

it('keeps subject, H3 and H3-Max separate from local budget estimates', () => {
  vi.stubEnv('MINIMAX_VIDEO_MODEL', 'MiniMax-H3');
  vi.stubEnv('MINIMAX_VIDEO_RESOLUTION', '2K');
  expect(describe('minimax-video', true).model).toBe('S2V-01');
  expect(describe('minimax-video')).toMatchObject({
    range: [4, 15],
    limit: 10,
    selected: '2K',
    resolutions: ['768P', '2K'],
    price: { basis: 'budgetPerSecond', cny: 0.15 },
  });
  vi.stubEnv('MINIMAX_VIDEO_MODEL', 'MiniMax-H3-Max');
  expect(describe('minimax-video')).toMatchObject({ selected: null, resolutions: ['480P', '768P'] });
  vi.stubEnv('KELING_VIDEO_MODEL', 'kling-v3');
  expect(describe('kling')).toMatchObject({ durations: [5, 10], model: 'kling-v3' });
});

it('retains honest empty states for malformed, pre-feature and no-candidate runs', () => {
  const saved = videoProfile([], 5, true, null);
  const { rerender } = render(
    <VideoProfilePanel assets={[row({ ...saved, candidates: [{ provider: {}, price: 'abc' }] })]} />,
  );
  expect(screen.getByText(/没有可用的开机/)).toBeTruthy();
  rerender(<VideoProfilePanel assets={[row(saved)]} />);
  expect(screen.getByText(/没有匹配的首选/)).toBeTruthy();
});

it('shows the known legacy path when account support for H3 is unavailable', () => {
  vi.stubEnv('MINIMAX_VIDEO_MODEL', 'MiniMax-H3');
  markH3Unavailable('unsupported');
  expect(describe('minimax-video').model).toBe('MiniMax-Hailuo-2.3');
});

it('uses adapter-specific catalog ranges and retains unknowns for private plugins', () => {
  vi.stubEnv('VIDU_MODEL', 'viduq4-preview');
  vi.stubEnv('VIDU_RESOLUTION', '4K');
  expect(describe('vidu')).toMatchObject({ model: 'viduq4-preview', range: [3, 16], selected: '4K' });
  vi.stubEnv('WAN_RESOLUTION', '1080P');
  vi.stubEnv('WAN_MODEL', 'wan3.0-video-prime');
  expect(describe('wan')).toMatchObject({ model: 'wan3.0-video-prime', range: [2, 30], selected: '1080P' });
  vi.stubEnv('LTX_MODEL_I2V', 'fal-ai/ltx-2.3/image-to-video');
  expect(describe('ltx')).toMatchObject({ durations: [6, 8, 10], selected: '1080p' });
  vi.stubEnv('GROK_VIDEO_MODEL', 'grok-imagine-video');
  expect(describe('grok-imagine').range).toEqual([1, 15]);
  expect(describe('seedance').durations).toEqual([4, 5, 8, 10, 15]);
  vi.stubEnv('LTX_MODEL_I2V', 'private-model');
  vi.stubEnv('SELFHOST_VIDEO_MODEL', 'private-model');
  expect(JSON.stringify([describe('ltx'), describe('selfhost')])).not.toContain('private-model');
});
