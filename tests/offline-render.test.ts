import { expect, it } from 'vitest';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { localRenderFormat as format, offlineTemplate } from '@/lib/offline-plan';
import { parseRenderPlan, renderOffline } from '@/lib/offline-render';
import { resolveFFmpegPath } from '@/lib/ffmpeg-bin';

const plan = { format, clips: [{ file: 'A.mp4' }, { file: 'B.mp4' }, { file: 'C.mp4' }] };
it('exports placeholders in source order and excludes names, prompts and links', () => {
  const shots = [11, 4, 9].map((shotNumber) => ({ shotNumber, mediaUrl: 'hidden', text: 'private' }));
  const tpl = offlineTemplate(shots);
  expect(tpl).toEqual({
    format,
    clips: [11, 4, 9].map((n) => ({ file: 'shot-' + n + '.mp4', start: 0, transition: 'cut', frames: 6 })),
  });
  expect(parseRenderPlan(tpl).map((i) => i.file)).toEqual(['shot-11.mp4', 'shot-4.mp4', 'shot-9.mp4']);
  expect(offlineTemplate([])).toBeNull();
  expect(offlineTemplate([...shots, ...shots])).toBeNull();
  expect(offlineTemplate([{ shotNumber: 0 }])).toBeNull();
  expect(offlineTemplate(Array.from({ length: 9 }, (_, i) => ({ shotNumber: i + 1 })))).toBeNull();
});
it('rejects external references, traversal and hidden files before executing media tools', () => {
  for (const file of [
    '../a.mp4',
    '/clip.mp4',
    'file:demo.mp4',
    'https://example.invalid/v.mp4',
    'C:\\example.mp4',
    'folder\\v.mp4',
    '.x.mp4',
    'x.mp4\n',
    'test.mov',
    '\0.mp4',
  ]) {
    expect(() => parseRenderPlan({ format, clips: [{ file }] })).toThrow(/本机/);
  }
  expect(parseRenderPlan({ format, clips: [{ file: '雨中 2.MP4', start: 1, end: 7 }] })).toHaveLength(1);
});
it('checks schema, frame ranges and explicit transition policies', () => {
  for (const invalid of [
    null,
    {},
    { ...plan, format: 'unknown' },
    { format, clips: [] },
    { format, clips: Array(9).fill(plan.clips[0]) },
    { ...plan, endpoint: 'url' },
  ])
    expect(() => parseRenderPlan(invalid)).toThrow();
  for (const fields of [
    { frames: 0 },
    { frames: 61 },
    { frames: 1.1 },
    { start: -1 },
    { end: null },
    { end: 0 },
    { start: 2, end: 2 },
    { start: 1.2 },
    { transition: 'constructor' },
    { transition: null },
    { speed: 4 },
  ]) {
    expect(() => parseRenderPlan({ format, clips: [plan.clips[0], { file: 'b.mp4', ...fields }] })).toThrow();
  }
  expect(() => parseRenderPlan({ format, clips: [{ file: 'a.mp4', transition: 'hold' }] })).toThrow(/第一镜/);
  const parsed = parseRenderPlan({
    format,
    clips: [plan.clips[0], { file: 'b.mp4', start: 1, end: 3, transition: 'hold', frames: 2 }],
  });
  expect(parsed[1]).toMatchObject({ choice: 'hold', frames: 2, start: 1, end: 3 });
});
it('refuses linked input and linked cache directories without writing through them', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wind-render-safety-'));
  try {
    const file = join(root, 'render-plan.json'),
      cache = join(root, '.wind-comic-offline'),
      target = join(root, 'outside');
    writeFileSync(file, JSON.stringify(plan));
    mkdirSync(target);
    symlinkSync(target, cache, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(renderOffline(file)).rejects.toThrow();
    expect(readdirSync(target)).toHaveLength(0);
    rmSync(cache);
    symlinkSync(file, join(root, 'A.mp4'));
    await expect(renderOffline(file)).rejects.toThrow(/符号链接/);
    expect(readFileSync(file, 'utf8')).toBe(JSON.stringify(plan));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
it('resumes an interrupted local run, repairs a damaged end clip and preserves earlier deliveries', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wind-resume-'));
  try {
    const file = join(root, 'render-plan.json'),
      cache = join(root, '.wind-comic-offline');
    writeFileSync(file, JSON.stringify(plan));
    for (const [i, c] of ['red', 'green', 'blue'].entries())
      execFileSync(resolveFFmpegPath(), [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=' + c + ':s=96x64:r=24',
        '-frames:v',
        '6',
        '-threads',
        '1',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        join(root, plan.clips[i].file),
      ]);
    await expect(
      renderOffline(file, (e) => {
        if (e.stage === 'clip' && e.index === 1) throw new Error('interrupt');
      }),
    ).rejects.toThrow('interrupt');
    expect(readdirSync(cache).filter((f) => f.startsWith('film-'))).toHaveLength(0);
    const resume = await renderOffline(file);
    expect(resume.events.map((e) => e.cached)).toEqual([true, true, false, false, false, false]);
    expect(resume.frames).toBe(18);
    const output = join(cache, resume.output),
      before = readFileSync(output);
    writeFileSync(join(cache, resume.clips[2] + '.mp4'), 'incomplete');
    const repair = await renderOffline(file);
    expect(repair.events.map((e) => e.cached)).toEqual([true, true, false, true, false, false]);
    expect(readFileSync(output).equals(before)).toBe(true);
    await expect(
      renderOffline(file, (e) => {
        if (e.stage === 'film') writeFileSync(file, JSON.stringify({ ...plan, clips: plan.clips.slice(1) }));
      }),
    ).rejects.toThrow(/清单发生变化/);
    writeFileSync(file, JSON.stringify(plan));
    await expect(
      renderOffline(file, (e) => {
        if (e.stage === 'film') writeFileSync(join(root, 'A.mp4'), 'changed');
      }),
    ).rejects.toThrow(/原片发生变化/);
    expect(readFileSync(output).equals(before)).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 90000);
