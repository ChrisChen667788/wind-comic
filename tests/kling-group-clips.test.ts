import { it, expect, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { resolveFFmpegPath } from '@/lib/ffmpeg-bin';
import { renderKlingGroup, planKlingGroup, splitGroupFile } from '@/lib/kling-group-clips';

it('rejects overflow and sub-minimum shots without making paid calls', () => {
  const plan = (durations: number[]) => planKlingGroup({
    shots: durations.map((duration, i) => ({ shotNumber: i + 1, visualPrompt: 'shot ' + i, duration })),
    totalSec: durations.reduce((a,b) => a+b),
  });
  expect(plan([3, 4])?.plan.totalSec).toBe(7);
  expect(plan([2, 5])).toBeNull();
  expect(plan([8, 8])).toBeNull();
});

it('splits a real red and blue video into separate shots and rejects short sources', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wc-clip-test-'));
  const input = join(dir, 'pair.mp4');
  const ff = resolveFFmpegPath();
  try {
    execFileSync(ff, ['-v','error','-f','lavfi','-i','color=red:s=64x64:r=10:d=3',
      '-f','lavfi','-i','color=blue:s=64x64:r=10:d=3','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0','-c:v','libx264',input]);
    const results = await splitGroupFile(input,[3,3],async bytes => {
      const file = join(dir,'part.mp4');
      writeFileSync(file,bytes);
      const rgb = execFileSync(ff, ['-v','error','-i',file,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
      return rgb[0] > rgb[2] ? 'red' : 'blue';
    });
    expect(results).toEqual(['red','blue']);
    await expect(splitGroupFile(input,[3,4],async () => '')).rejects.toThrow(/时长不足/);
  } finally { rmSync(dir,{recursive:true,force:true}); }
}, 30000);

it('skips a group that exceeds the remaining task budget before submitting it', async () => {
  const { TaskBudget } = await import('@/lib/task-budget');
  const generateMultiShot = vi.fn();
  const budget = new TaskBudget(0.01);
  const shots = [1, 2].map(shotNumber => ({ shotNumber, visualPrompt: 'shot ' + shotNumber, duration: 5 }));
  expect(await renderKlingGroup({ shots, totalSec: 10 }, { generateMultiShot }, {}, {
    userId: 'member', projectId: 'film', budget,
  })).toBeNull();
  expect(generateMultiShot).not.toHaveBeenCalled();
  expect(budget.snapshot().spentCny).toBe(0);
});

it('bills once for the submitted group even when the local split cannot start', async () => {
  const { TaskBudget } = await import('@/lib/task-budget');
  const logs = await import('@/lib/repos/cost-log-repo');
  const assets = await import('@/lib/asset-storage');
  const budget = new TaskBudget(100);
  const shots = [4, 5].map(shotNumber => ({ shotNumber, visualPrompt: 'scene ' + shotNumber, duration: 4 }));
  const group = { shots, totalSec: 8 };
  const plan = planKlingGroup(group)!.plan;
  const record = vi.spyOn(logs, 'recordCostLog').mockResolvedValue(true);
  const persist = vi.spyOn(assets, 'persistAsset').mockResolvedValue(null);
  const generateMultiShot = vi.fn(async () => ({ videoUrl: 'https://example.invalid/group', model: 'kling-v3', plan }));
  vi.stubEnv('MOCK_ENGINES', '0');
  try {
    await expect(renderKlingGroup(group, { generateMultiShot }, {}, { userId: 'owner', projectId: 'film', budget }))
      .rejects.toThrow(/暂时无法保存/);
    expect(persist).toHaveBeenCalledOnce();
    expect(generateMultiShot).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledOnce();
    expect(budget.snapshot().spentCny).toBeGreaterThan(0);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({
      durationSec: 8, costCny: budget.snapshot().spentCny, metadata: { shotNumber: 4, groupShots: [4, 5] },
    }));
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
});
