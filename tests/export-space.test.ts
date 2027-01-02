import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import { estimateExport, safetyBytes } from '@/lib/export-space';
import { writeExport, stopOnLowSpace, exportFailure, ExportSpaceError, availableForExport } from '@/lib/export-write';
import { runFfmpeg } from '@/lib/ffmpeg-bin';
import { transcodeToResolution } from '@/lib/video-transcode';
import { probeMediaFull } from '@/lib/film-health';
import { exportForPlatform } from '@/services/video-export-service';

const MiB = 1024 ** 2;
const budget = estimateExport(MiB, 10, 1920 * 1080);
let dir: string, file: string;
const prior = Buffer.from('keep the earlier delivery');
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wc-space-'));
  file = path.join(dir, 'film.mp4');
  fs.writeFileSync(file, prior);
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});
function fakeSpace(bytes: number) {
  const spy = vi.spyOn(fs.promises, 'statfs');
  const set = (n: number) => spy.mockResolvedValue({ bsize: BigInt(1), bavail: BigInt(n) } as any);
  set(bytes);
  return set;
}
function kept() {
  expect(fs.readFileSync(file)).toEqual(prior);
  expect(fs.readdirSync(dir)).toEqual(['film.mp4']);
}
it('估算按帧幅和时长分级，现有上传源或代理不重复扣除。无时长时明确标识', () => {
  const large = estimateExport(MiB, 10, 3840 * 2160),
    fallback = estimateExport(40 * MiB, undefined, 3840 * 2160);
  expect(budget.upload).toBe(MiB);
  expect(budget.proxy).toBe(2500000);
  expect(budget.needed).toBe(budget.output + budget.temporary + safetyBytes);
  expect(large.needed).toBeGreaterThan(budget.needed);
  expect(fallback.durationKnown).toBe(false);
  expect(fallback.output).toBe(160 * MiB);
  expect(() => estimateExport(-1, 5, 1)).toThrow();
});
it('开工前不够用时拒绝启动，也不在旧交付旁留下半成品', async () => {
  fakeSpace(budget.needed - 1);
  const start = vi.fn();
  await expect(writeExport(file, budget, start)).rejects.toBeInstanceOf(ExportSpaceError);
  expect(start).not.toHaveBeenCalled();
  kept();
});
it('同卷任务共享预约，结束后归还，独立临时文件只在成功后替换', async () => {
  fakeSpace(budget.needed);
  await writeExport(file, budget, async (part) => {
    expect(await availableForExport(dir)).toBe(safetyBytes);
    await expect(writeExport(path.join(dir, 'other.mp4'), budget, async () => {})).rejects.toThrow(
      /空间不足/,
    );
    fs.writeFileSync(part, 'updated');
    expect(fs.readFileSync(file)).toEqual(prior);
  });
  expect(await availableForExport(dir)).toBe(budget.needed);
  expect(fs.readdirSync(dir)).toEqual(['film.mp4']);
  expect(fs.readFileSync(file, 'utf8')).toBe('updated');
});
it('中途空间耗尽，收到取消信号后收尾，保留旧片和其他任务的工作目录', async () => {
  const set = fakeSpace(budget.needed);
  const other = path.join(dir, '.wc-export-other');
  fs.mkdirSync(other);
  let aborted = false;
  await expect(
    writeExport(file, budget, async (part, signal) => {
      fs.writeFileSync(part, Buffer.alloc(8192));
      set(safetyBytes - 1);
      await new Promise<void>((resolve, reject) => {
        const limit = setTimeout(() => reject(Error('cancel not observed')), 3500);
        signal.addEventListener('abort', () => {
          aborted = true;
          clearTimeout(limit);
          resolve();
        });
      });
    }),
  ).rejects.toThrow(/空间不足/);
  expect(aborted).toBe(true);
  expect(fs.existsSync(other)).toBe(true);
  fs.rmdirSync(other);
  kept();
});
it('在轮询前结束也复核磁盘，配额错误给出安全的 507', async () => {
  const set = fakeSpace(budget.needed);
  await expect(
    writeExport(file, budget, async (part) => {
      fs.writeFileSync(part, 'incomplete');
      set(0);
    }),
  ).rejects.toThrow(/空间不足/);
  set(budget.needed);
  const failure = await writeExport(file, budget, async () => {
    throw Object.assign(new Error('private path'), { code: 'EDQUOT' });
  }).catch(exportFailure);
  expect(failure?.status).toBe(507);
  const msg = await failure?.text();
  expect(msg).toContain('预计需要');
  expect(msg).not.toContain('private path');
  kept();
});
it('真实 FFmpeg 完成转码及平台导出，强制重转空间不足时保留可播放旧片', async () => {
  const source = path.join(dir, 'source.mp4');
  await runFfmpeg(['-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=5:d=0.6', '-an', '-c:v', 'libx264', source]);
  const transcode = () =>
    transcodeToResolution({ sourcePath: source, outputDir: dir, resolution: '720p', forceRetranscode: true });
  const result = await transcode();
  const exported = await exportForPlatform({
    inputPath: source,
    aspect: '9:16',
    outputDir: dir,
    fit: 'contain',
  });
  expect((await probeMediaFull(result.outputPath))?.height).toBe(720);
  const clip = await probeMediaFull(exported.outputPath);
  expect(clip!.height).toBeGreaterThan(clip!.width);
  const before = fs.readFileSync(result.outputPath);
  fakeSpace(0);
  await expect(transcode()).rejects.toThrow(/空间不足/);
  expect(fs.readFileSync(result.outputPath)).toEqual(before);
  expect(fs.readdirSync(dir).some((name) => name.startsWith('.wc-export-'))).toBe(false);
}, 45000);

it('空间告警能在编码进程启动前或启动后生效，只中止一次', () => {
  for (const before of [true, false]) {
    const controller = new AbortController();
    const kill = vi.fn();
    if (before) controller.abort();
    stopOnLowSpace({ kill }, controller.signal);
    if (!before) expect(kill).not.toHaveBeenCalled();
    controller.abort();
    controller.abort();
    expect(kill).toHaveBeenCalledExactlyOnceWith('SIGKILL');
  }
});
