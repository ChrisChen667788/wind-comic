import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveFFmpegPath } from '@/lib/ffmpeg-bin';
import { contentStamp, probeTrimVideo } from '@/lib/clip-trim-media';
import { joinShots } from '@/lib/transition-join';
import { expect, it } from 'vitest';
import { boundaryPlan, type BoundaryChoice } from '@/lib/transition-boundary';

function plan(a: number, b: number, frames: number, choice: BoundaryChoice) {
  return boundaryPlan(
    { left: { start: 3, end: a + 3 }, right: { start: 0, end: b }, frames, choice },
    a + 3,
    b,
    '24/1',
  );
}
it('keeps a clean frame on each side and never borrows unavailable handles', () => {
  expect(plan(3, 4, 6, 'shorten')).toMatchObject({ overlap: 2, offset: 1, before: 0, after: 0, output: 5 });
  expect(plan(3, 4, 6, 'hold')).toMatchObject({ overlap: 6, offset: 1, before: 4, after: 3, output: 8 });
  expect(plan(3, 4, 6, 'cut')).toMatchObject({ overlap: 0, offset: 3, before: 0, after: 0, output: 7 });
  expect(plan(1, 1, 6, 'shorten')).toMatchObject({ overlap: 0, available: 0 });
  expect(plan(1, 1, 6, 'hold')).toMatchObject({ overlap: 6, output: 8 });
});
it('bounds integer ranges, overlap length, policy and final duration', () => {
  for (const invalid of [0, -1, 1.5, 61, Infinity, NaN]) expect(plan(3, 5, invalid, 'hold')).toBeNull();
  expect(plan(1, 0, 6, 'shorten')).toBeNull();
  expect(plan(1, 3, 6, 'unknown' as BoundaryChoice)).toBeNull();
  expect(plan(1520, 1510, 25, 'hold')).toBeNull();
  for (let a = 1; a <= 15; a++)
    for (let b = 1; b <= 15; b++)
      for (const choice of ['hold', 'shorten', 'cut'] as const) {
        const p = plan(a, b, 6, choice)!;
        expect(p.offset).toBeGreaterThanOrEqual(1);
        expect(p.output - p.offset - p.overlap).toBeGreaterThanOrEqual(1);
        expect(p.output).toBe(a + p.before + b + p.after - p.overlap);
      }
});

it('preserves a distinct last frame when restoring CFR for fractional-rate dissolves', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wc-dissolve-'));
  try {
    const inputs = ['red', 'blue'].map((color, i) => {
      const file = join(dir, i + '.mp4');
      execFileSync(resolveFFmpegPath(), [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=' + color + ':s=160x90:d=1:r=30000/1001',
        ...(i ? ['-vf', "drawbox=color=lime:t=fill:enable='eq(n,6)'"] : []),
        '-c:v',
        'libx264',
        '-threads',
        '1',
        '-pix_fmt',
        'yuv420p',
        file,
      ]);
      const bytes = readFileSync(file);
      return { bytes, stamp: contentStamp(bytes) };
    });
    for (const [choice, count] of [
      ['shorten', 5],
      ['hold', 8],
    ] as const) {
      const file = join(dir, choice + '.mp4');
      writeFileSync(
        file,
        await joinShots(inputs[0], inputs[1], {
          left: { start: 2, end: 5 },
          right: { start: 3, end: 7 },
          choice,
          frames: 6,
        }),
      );
      expect(await probeTrimVideo(file)).toMatchObject({ rate: '30000/1001', frames: count });
      const pixels = execFileSync(resolveFFmpegPath(), [
        '-nostdin',
        '-v',
        'error',
        '-i',
        file,
        '-vf',
        'scale=1:1,format=rgb24',
        '-f',
        'rawvideo',
        '-',
      ]);
      expect(pixels.length).toBe(count * 3);
      expect(pixels[0]).toBeGreaterThan(180);
      expect(pixels.at(-2)).toBeGreaterThan(180);
      expect(pixels.at(-4)).toBeGreaterThan(100);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);

it('keeps audio aligned on short, asymmetric and one-sided dissolves', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wc-dissolve-audio-'));
  try {
    const [silent, audible] = [false, true].map((sound) => {
      const file = join(dir, sound + '.mp4');
      execFileSync(resolveFFmpegPath(), [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=160x90:d=1:r=24',
        ...(sound ? ['-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=1', '-c:a', 'aac'] : []),
        '-c:v',
        'libx264',
        '-threads',
        '1',
        '-pix_fmt',
        'yuv420p',
        file,
      ]);
      const bytes = readFileSync(file);
      return { bytes, stamp: contentStamp(bytes) };
    });
    for (const rightOnly of [true, false]) {
      const file = join(dir, rightOnly ? 'in.mp4' : 'out.mp4');
      writeFileSync(
        file,
        await joinShots(rightOnly ? silent : audible, rightOnly ? audible : silent, {
          left: { start: 2, end: 4 },
          right: { start: 0, end: 2 },
          choice: 'shorten',
          frames: 1,
        }),
      );
      const info = await probeTrimVideo(file);
      expect(info).toMatchObject({ frames: 3, rate: '24/1', sound: true });
      expect(info.audioSeconds).toBeCloseTo(0.125, 2);
      const pcm = execFileSync(resolveFFmpegPath(), [
        '-nostdin',
        '-v',
        'error',
        '-i',
        file,
        '-map',
        '0:a:0',
        '-ac',
        '1',
        '-ar',
        '48000',
        '-f',
        's16le',
        '-',
      ]);
      const peak = (start: number) => {
        let result = 0;
        for (let i = start; i < start + 1000; i++)
          result = Math.max(result, Math.abs(pcm.readInt16LE(i * 2)));
        return result;
      };
      expect(peak(rightOnly ? 4500 : 500)).toBeGreaterThan(1000);
      expect(peak(rightOnly ? 500 : 4500)).toBeLessThan(100);
      // Exercise the input queues beyond a single AAC packet.
      writeFileSync(
        file,
        await joinShots(rightOnly ? silent : audible, rightOnly ? audible : silent, {
          left: { start: 2, end: 14 },
          right: { start: 0, end: 13 },
          choice: 'shorten',
          frames: 3,
        }),
      );
      const longer = await probeTrimVideo(file);
      expect(longer).toMatchObject({ frames: 22, rate: '24/1', sound: true });
      expect(longer.audioSeconds).toBeCloseTo(22 / 24, 2);
    }
    const both = join(dir, 'both.mp4');
    writeFileSync(
      both,
      await joinShots(audible, audible, {
        left: { start: 2, end: 18 },
        right: { start: 0, end: 7 },
        choice: 'hold',
        frames: 3,
      }),
    );
    const info = await probeTrimVideo(both);
    expect(info).toMatchObject({ frames: 20, rate: '24/1', sound: true });
    expect(info.audioSeconds).toBeCloseTo(20 / 24, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
