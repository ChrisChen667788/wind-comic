import { expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { describeClipColor, planClipColor, readClipColor } from '@/lib/clip-color';
import { resolveFFmpegPath } from '@/lib/ffmpeg-bin';
import { contentStamp, probeTrimVideo } from '@/lib/clip-trim-media';
import { joinShots } from '@/lib/transition-join';

const video = {
  color_space: 'bt709',
  color_transfer: 'bt709',
  color_primaries: 'bt709',
  color_range: 'tv',
  pix_fmt: 'yuv420p',
};
const tv = readClipColor(video),
  pc = readClipColor({ ...video, color_range: 'pc', pix_fmt: 'yuvj420p' });
const none = readClipColor({ pix_fmt: 'yuv420p' });
it('separates untagged material from confirmed BT.709 samples and never copies arbitrary metadata', () => {
  expect(planClipColor(none, none)).toMatchObject({ allowed: true, convert: false, known: false });
  expect(planClipColor(tv, none).allowed).toBe(false);
  expect(planClipColor(pc, tv)).toMatchObject({ allowed: true, convert: true });
  expect(planClipColor(tv, tv)).toMatchObject({ allowed: true, convert: false });
  expect(
    readClipColor({
      color_transfer: 'https://example.invalid/private',
      color_space: 'unknown',
      color_primaries: null,
      color_range: 'reserved',
      pix_fmt: 'yuv420p',
    }),
  ).toEqual(none);
});
it('blocks HDR sources, mismatched transfer tags, unsupported bit depths and partial tags', () => {
  for (const transfer of ['arib-std-b67', 'smpte2084']) {
    const hdr = { ...tv, transfer };
    expect(describeClipColor(hdr).hdr).toBe(true);
    expect(describeClipColor(hdr).details).toContain(transfer === 'smpte2084' ? 'PQ' : 'HLG');
    expect(planClipColor(hdr, hdr).allowed).toBe(false);
  }
  for (const input of [
    { transfer: 'bt2020-10' },
    { matrix: 'bt2020nc' },
    { primaries: 'bt2020' },
    { range: '' },
    { format: 'yuv420p10le' },
  ]) {
    expect(planClipColor(pc, { ...tv, ...input }).allowed).toBe(false);
  }
});
it('normalizes actual full-range luma on consent and verifies the output tags on both sides', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wc-grey-test-'));
  const ff = resolveFFmpegPath();
  try {
    const fixture = async (range: 'pc' | 'tv') => {
      const filename = join(dir, range + '.mp4');
      const levels = range === 'pc' ? [0, 64, 128, 192, 255] : [16, 71, 126, 181, 235];
      const surface = Buffer.alloc((160 * 96 * 3) / 2, 128);
      for (let i = 0; i < 160 * 96; i++) surface[i] = levels[Math.floor((i % 160) / 32)];
      execFileSync(
        ff,
        [
          '-nostdin',
          '-v',
          'error',
          '-f',
          'rawvideo',
          '-pix_fmt',
          'yuv420p',
          '-s',
          '160x96',
          '-r',
          '24',
          '-i',
          'pipe:0',
          // The raw values already have the intended range. Mark them before pixel format
          // negotiation, or FFmpeg can expand a full-range ramp a second time.
          '-vf',
          'setparams=range=' + range + ':color_primaries=bt709:color_trc=bt709:colorspace=bt709',
          '-an',
          '-c:v',
          'libx264',
          '-qp',
          '0',
          '-threads',
          '1',
          '-colorspace',
          'bt709',
          '-color_trc',
          'bt709',
          '-color_primaries',
          'bt709',
          '-color_range',
          range,
          '-x264-params',
          'colorprim=bt709:transfer=bt709:colormatrix=bt709',
          filename,
        ],
        { input: Buffer.concat(Array(12).fill(surface)) },
      );
      // Verify the actual encoded input before testing the transition.
      const { color } = await probeTrimVideo(filename);
      expect(color).toMatchObject({ range, primaries: 'bt709', transfer: 'bt709', matrix: 'bt709' });
      const raw = execFileSync(ff, [
        '-v', 'error', '-i', filename, '-frames:v', '1', '-c:v', 'rawvideo', '-f', 'rawvideo', 'pipe:1',
      ]);
      expect(raw.equals(surface)).toBe(true);
      const bytes = readFileSync(filename);
      return { bytes, stamp: contentStamp(bytes) };
    };
    const first = await fixture('pc'),
      second = await fixture('tv');
    const op = {
      left: { start: 0, end: 12 },
      right: { start: 0, end: 12 },
      choice: 'shorten' as const,
      frames: 6,
    };
    await expect(joinShots(first, second, op)).rejects.toMatchObject({ status: 400 });
    const result = await joinShots(first, second, { ...op, mapFull: true });
    const file = join(dir, 'out.mp4');
    writeFileSync(file, result);
    const check = await probeTrimVideo(file);
    expect(check.color).toEqual(tv);
    expect(check.frames).toBe(18);
    const raw = execFileSync(ff, ['-v', 'error', '-i', file, '-c:v', 'rawvideo', '-f', 'rawvideo', 'pipe:1']);
    const expected = [16, 71, 126, 181, 235];
    for (let n = 0; n < check.frames; n++)
      for (let j = 0; j < 5; j++)
        expect(Math.abs(raw[n * 160 * 96 * 1.5 + 40 * 160 + 16 + j * 32] - expected[j])).toBeLessThanOrEqual(
          2,
        );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
