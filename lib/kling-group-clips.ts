import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { resolveFFmpegPath } from './ffmpeg-bin';
import { probeMediaFull } from './film-health';
import { storagePut } from './storage';
import { persistAsset } from './asset-storage';
import { planMultiShot } from './kling-multishot';
import type { ShotGroup } from './multi-shot-merge';
import type { KlingService } from '@/services/kling.service';
import type { TaskBudget } from './task-budget';
import { videoCharge } from './ark-video-usage';

const run = promisify(execFile);
export function planKlingGroup(group: ShotGroup) {
  const specs = group.shots.map(s => ({ prompt: s.visualPrompt || s.sceneDescription || '', durationSec: s.duration ?? 5 }));
  const plan = planMultiShot(specs);
  if (plan.shots.length < 2 || plan.overflow.length || new Set(group.shots.map(s => s.shotNumber)).size !== specs.length ||
      plan.shots.some((s, i) => s.duration !== specs[i].durationSec)) return null;
  return { plan, specs };
}

// 按实际镜头边界切开，避免每个分镜都从整组视频的第零秒播放。
export async function splitGroupFile(path: string, durations: number[], save: (bytes: Buffer) => Promise<string>) {
  const total = durations.reduce((a, b) => a + b, 0);
  if (durations.length < 2 || durations.some(n => !Number.isInteger(n) || n < 3) || total > 15) throw Error('分镜时长无效');
  const source = await probeMediaFull(path);
  if (!source || source.durationSec < total - 0.15) throw Error('多镜视频时长不足');
  const dir = await mkdtemp(join(tmpdir(), 'wc-shots-'));
  try {
    let start = 0;
    const urls: string[] = [];
    for (const duration of durations) {
      const target = join(dir, start + '.mp4');
      await run(resolveFFmpegPath(), ['-v', 'error', '-nostdin', '-ss', String(start), '-i', path, '-t', String(duration),
        '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'aac',
        '-movflags', '+faststart', target], { timeout: 120000 });
      const part = await probeMediaFull(target);
      if (!part || Math.abs(part.durationSec - duration) > 0.15) throw Error('分镜切分时长不符');
      urls.push(await save(await readFile(target)));
      start += duration;
    }
    return urls;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export async function splitKlingResult(videoUrl: string, group: ShotGroup) {
  const source = await persistAsset(videoUrl, { ext: '.mp4', contentType: 'video/mp4' });
  if (!source) throw Error('多镜视频暂时无法保存');
  const parts = await splitGroupFile(source.absPath, group.shots.map(s => s.duration ?? 5),
    async bytes => (await storagePut(bytes, 'video/mp4', 'mp4')).url);
  return new Map(group.shots.map((s, i) => [s.shotNumber, parts[i]]));
}


export async function renderKlingGroup(group: ShotGroup, service: Pick<KlingService, 'generateMultiShot'>,
  options: Parameters<KlingService['generateMultiShot']>[1],
  ctx: { userId: string; projectId: string; budget: TaskBudget }) {
  const prepared = planKlingGroup(group);
  if (!prepared || process.env.MOCK_ENGINES === '1') return null;
  const snapshot = ctx.budget.snapshot();
  const cost = videoCharge('kling', prepared.plan.totalSec).costCny;
  if (snapshot.state !== 'ok' || (snapshot.limitCny > 0 && snapshot.remainingCny < cost)) return null;
  const { recordCostLog } = await import('./repos/cost-log-repo');
  const result = await service.generateMultiShot(prepared.specs, options);
  // 先记账再拆分，拆分失败也保留一次实际生成记录。
  ctx.budget.request(cost, '可灵多镜合并');
  await recordCostLog({ userId: ctx.userId, projectId: ctx.projectId, engine: 'video-kling',
    durationSec: result.plan.totalSec, costCny: cost,
    metadata: { shotNumber: group.shots[0].shotNumber, groupShots: group.shots.map(s => s.shotNumber) } });
  return splitKlingResult(result.videoUrl, group);
}
