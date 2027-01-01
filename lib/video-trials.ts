import { videoCostSummary, readVideoCost, type VideoCostEvidence } from './video-cost-evidence';
import type { VideoReadiness } from './shot-video-capabilities';

export const trialProviders = [
  'Seedance（方舟）',
  'Seedance',
  'MiniMax',
  'Veo',
  '可灵',
  'Grok',
  'Vidu',
  '万相',
  'LTX',
  'HappyHorse',
] as const;
export type TrialProvider = (typeof trialProviders)[number];
export const isTrialProvider = (name: unknown): name is TrialProvider =>
  trialProviders.some((item) => item === name);

export const tasks = [
  {
    id: 'first',
    prompt: '海边小店外，一只蓝色风车在微风中慢慢转动，机位固定。',
    criterion: '五秒内风车形状稳定，景别不变。',
  },
  {
    id: 'subject',
    prompt: '穿橙色围裙的店员从左侧走向门口，停下并转头。',
    criterion: '人物与参考一致，围裙颜色和行进方向不变。',
  },
  {
    id: 'last',
    prompt: '从关着的木门推近到半开的木门，室内灯光逐渐亮起。',
    criterion: '首尾帧构图吻合，中间没有跳切。',
  },
] as const;
export type TrialTask = (typeof tasks)[number]['id'];
export type TrialReceipt = {
  provider: TrialProvider;
  at: string;
  elapsedMs: number;
  shot: number;
  complete: boolean;
  cost: VideoCostEvidence;
};
export type TrialSelection = { index: number; task: TrialTask; usable: boolean };
export function trialChecklist(data: VideoReadiness) {
  const capabilities =
    data.videoPriority === 'demo' || data.videoPriority === 'legacy'
      ? undefined
      : data.shotCapabilities?.['5s'];
  return tasks.map((t) => ({
    ...t,
    providers: trialProviders.filter((p) => capabilities?.[t.id]?.includes(p)),
  }));
}

// Only built-in public labels and metrics cross the export boundary. No spread of
// user-supplied rows or provider fields. A checklist is never empirical evidence.
export function trialReport(data: VideoReadiness, receipts: TrialReceipt[], selections: TrialSelection[]) {
  const checklist = trialChecklist(data);
  const seen = new Set<number>();
  const observations: {
    provider: TrialProvider;
    task: TrialTask;
    elapsedMs: number;
    usable: boolean;
    cost: VideoCostEvidence;
  }[] = [];
  for (const selection of selections) {
    const index = selection.index;
    const receipt = receipts[index];
    const task = checklist.find((t) => t.id === selection.task);
    if (
      !Number.isInteger(index) ||
      seen.has(index) ||
      !receipt ||
      !task ||
      !isTrialProvider(receipt.provider) ||
      !task.providers.includes(receipt.provider) ||
      !Number.isSafeInteger(receipt.elapsedMs) ||
      receipt.elapsedMs <= 0 ||
      typeof selection.usable !== 'boolean'
    )
      continue;
    seen.add(index);
    const cost = readVideoCost(JSON.stringify(receipt.cost));
    observations.push({
      provider: receipt.provider,
      task: task.id,
      elapsedMs: receipt.elapsedMs,
      usable: receipt.complete === true && selection.usable,
      cost,
    });
  }
  function metrics(shots: typeof observations) {
    return {
      attempts: shots.length,
      usable: shots.filter((r) => r.usable).length,
      meanMs: Math.round(shots.reduce((n, r) => n + r.elapsedMs, 0) / shots.length),
      cost: videoCostSummary(shots),
    };
  }
  const measured = trialProviders.flatMap((provider) => {
    const shots = observations.filter((r) => r.provider === provider);
    if (!shots.length) return [];
    const cases = tasks.map(({ id: task }) => {
      const sample = shots.filter((r) => r.task === task);
      return { task, count: sample.length, metrics: sample.length ? metrics(sample) : null };
    });
    return [{ provider, ...metrics(shots), cases }];
  });
  return {
    format: 'wind-comic/video-trials/1',
    seconds: 5,
    aspect: '16:9',
    checklist,
    measured,
    basis: measured.length ? 'owner-confirmed-receipts' : 'contract-only',
  };
}
