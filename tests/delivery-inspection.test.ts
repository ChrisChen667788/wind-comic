import { it, expect } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { sampleDelivery, parseInspectionPlan, inspectPixels, frameStride } from '@/lib/delivery-inspection';
import { inspectText, inspectDelivery } from '@/lib/inspect-delivery';
import { resolveFFmpegPath } from '@/lib/ffmpeg-bin';

it('requires explicit expectations and rejects ambiguous paths, impossible cuts, unsorted exclusions and excessive duration', () => {
  expect(parseInspectionPlan(sampleDelivery)).toEqual(sampleDelivery);
  for (const diff of [
    { file: '../x.mp4' },
    { required: ['a', 'A'] },
    { required: ['./copy'] },
    { file: 'http://example.invalid/a.mp4' },
    { captions: [{ file: 'x.srt', count: 0 }] },
    { channels: 10 },
    { height: 721 },
    { frames: 3601 },
    { frames: 3600, rate: '24/1' },
    { rate: '23.98' },
    { cuts: [0] },
    { cuts: [96] },
    { cuts: [90, 50] },
    {
      blackAllowed: [
        { start: 0, end: 24 },
        { start: 14, end: 25 },
      ],
    },
    { unexpected: true },
  ])
    expect(() => parseInspectionPlan({ ...sampleDelivery, ...diff })).toThrow();
});
it('locates the first bad frame and supports specific half-open intentional blackouts', () => {
  const data = new Uint8Array(96 * frameStride).fill(144);
  data.fill(0, 16 * frameStride, 18 * frameStride);
  expect(inspectPixels(data, sampleDelivery).map((r) => [r.code, r.frame])).toEqual([
    ['black', 16],
    ['cut', 24],
  ]);
  expect(
    inspectPixels(data, { ...sampleDelivery, cuts: [], blackAllowed: [{ start: 16, end: 18 }] }),
  ).toEqual([]);
  expect(
    inspectPixels(data, { ...sampleDelivery, cuts: [], blackAllowed: [{ start: 16, end: 17 }] })[0].frame,
  ).toBe(17);
  expect(inspectPixels(data.subarray(0, 95 * frameStride), sampleDelivery).at(-1)).toMatchObject({
    code: 'length',
    frame: 95,
  });
});
it('checks numbered sidecar count, encoding, format, overlaps and endpoint without returning dialogue', () => {
  const row = '1\n00:00:00,000 --> 00:00:01,000\nprivate-line\n';
  const c = { file: 'a.srt', count: 1 };
  expect(inspectText(row, c, 1000, 1)).toBeUndefined();
  expect(inspectText(row, c, 999, 1)?.code).toBe('caption-time');
  expect(inspectText(row, { ...c, count: 2 }, 1000, 1)?.code).toBe('caption-count');
  const bad = inspectText(
    row + '\n2\n00:00:00,990 --> 00:00:02,000\nprivate-line',
    { ...c, count: 2 },
    2000,
    1,
  );
  expect(bad?.code).toBe('caption-overlap');
  expect(JSON.stringify(bad)).not.toContain('private-line');
  const vtt = 'WEBVTT\n\n' + row.replaceAll(',', '.');
  expect(inspectText(vtt, { file: 'a.vtt', count: 1 }, 1000, 1)).toBeUndefined();
  expect(inspectText(vtt, c, 1000, 1)?.code).toBe('caption-format');
});
it('decodes fractional-rate pictures and a 5.1 mix, locates a shifted cut and leaves the original untouched', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wind-qc-'));
  try {
    const file = join(dir, 'film.mp4'),
      plan = join(dir, 'plan.json');
    execFileSync(resolveFFmpegPath(), [
      '-nostdin',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=red:s=160x90:r=30000/1001',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=channel_layout=5.1:sample_rate=48000',
      '-t',
      '1.001',
      '-vf',
      "drawbox=x=0:y=0:w=iw:h=ih:color=blue:t=fill:enable='gte(n,15)'",
      '-c:v',
      'libx264',
      '-threads',
      '1',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      file,
    ]);
    const bytes = readFileSync(file);
    const input = {
      ...sampleDelivery,
      rate: '30000/1001',
      width: 160,
      height: 90,
      frames: 30,
      channels: 6,
      cuts: [15],
      captions: [],
    };
    writeFileSync(plan, JSON.stringify(input));
    const pass = await inspectDelivery(plan);
    expect(pass.issues).toEqual([]);
    expect(pass.ok).toBe(true);
    expect(pass.actual).toMatchObject({
      channels: 6,
      rate: '30000/1001',
      frames: 30,
      width: 160,
      height: 90,
    });
    writeFileSync(
      plan,
      JSON.stringify({
        ...input,
        channels: 2,
        cuts: [14],
        width: 90,
        height: 160,
        required: ['missing.bin'],
        captions: [{ file: 'not-here.vtt', count: 1 }],
      }),
    );
    const fail = await inspectDelivery(plan);
    expect(fail.ok).toBe(false);
    expect(fail.firstFrame).toBe(14);
    expect(fail.issues.map((r) => r.code)).toEqual([
      'geometry',
      'channels',
      'cut',
      'caption-missing',
      'missing',
    ]);
    expect(JSON.stringify(fail)).not.toContain('not-here.vtt');
    expect(readFileSync(file).equals(bytes)).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
