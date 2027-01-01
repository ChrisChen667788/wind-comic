import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  readVideoCost,
  videoCostEvidence,
  formatVideoAmount,
  videoCostSummary,
} from '@/lib/video-cost-evidence';
import { acceptedVideoRequest, submitVideoOnce, videoReceipts } from '@/lib/repos/video-submission-repo';

const raw = {
  provider: 'seedance-ark',
  videoUrl: 'https://example.invalid/result',
  upstreamId: 'private-task',
};
const receipt = { currency: 'CNY', amount: 1.28, final: true, taskId: 'private-task' } as const;
const missing = { source: 'unknown', cny: null };
it('prefers a final matching receipt to estimates and accepts confirmed zero', () => {
  expect(videoCostEvidence({ ...raw, estCostCny: 50, billingReceipt: receipt })).toEqual({
    source: 'receipt',
    cny: 1.28,
  });
  expect(videoCostEvidence({ ...raw, billingReceipt: { ...receipt, amount: 0 } })).toEqual({
    source: 'receipt',
    cny: 0,
  });
});
it.each([
  { currency: 'USD' },
  { final: false },
  { taskId: 'different' },
  { amount: -1 },
  { amount: null },
  { amount: Infinity },
  { amount: '1.28' },
  { amount: 0.0000001 },
])('rejects invalid billing fields %o', (bad) => {
  expect(
    videoCostEvidence({ ...raw, estCostCny: 50, billingReceipt: { ...receipt, ...bad } as any }),
  ).toEqual(missing);
});
it('keeps usage and list price separate from settlement', () => {
  const arkUsage = { model: 'fixture', resolution: '720p', completionTokens: 12000 };
  expect(videoCostEvidence({ ...raw, arkUsage })).toEqual(missing);
  expect(videoCostEvidence({ ...raw, arkUsage: { ...arkUsage, estCostCny: 0.55 } })).toEqual({
    source: 'estimate',
    basis: 'tokens',
    cny: 0.55,
  });
  expect(videoCostEvidence({ ...raw, estCostCny: 0 })).toEqual(missing);
  expect(videoCostEvidence({ ...raw, durationSec: 10 })).toEqual(missing);
});
it('discards invalid and extra stored fields and never mixes the subtotals', () => {
  for (const raw of [null, undefined, '{', '{}', '{"cny":1,"source":"bad"}', '{"source":"estimate","cny":0}'])
    expect(readVideoCost(raw)).toEqual(missing);
  const cost = readVideoCost('{"source":"receipt","cny":3,"url":"private"}');
  expect(cost).toEqual({ source: 'receipt', cny: 3 });
  const totals = videoCostSummary([
    { cost },
    { cost: videoCostEvidence({ ...raw, estCostCny: 0.0012 }) },
    {},
    { cost: videoCostEvidence() },
  ]);
  expect(totals).toEqual({ receipt: { count: 1, cny: 3 }, estimate: { count: 1, cny: 0.0012 }, unknown: 2 });
  expect(formatVideoAmount(0.0012)).toBe('¥0.0012');
  expect(formatVideoAmount(videoCostSummary([{}]).receipt.cny)).toBe('—');
});
it('binds the evidence to the task that was accepted and redacts raw receipts in stored records', async () => {
  const projectId = randomUUID(),
    run = randomUUID();
  for (const shot of [1, 2, 3]) {
    await submitVideoOnce({ projectId, run, shot }, raw.provider, 0, async () => {
      await acceptedVideoRequest(shot === 2 ? 'mismatch' : raw.upstreamId);
      return shot === 3 ? { ...raw, estCostCny: 0.21 } : { ...raw, billingReceipt: receipt };
    });
  }
  const rows = await videoReceipts(projectId);
  expect(JSON.stringify(rows)).not.toMatch(/private|mismatch|example|cost_evidence/);
  expect(rows.find((x) => x.shot_number === 2)?.cost).toEqual(missing);
  expect(videoCostSummary(rows)).toEqual({
    receipt: { count: 1, cny: 1.28 },
    estimate: { count: 1, cny: 0.21 },
    unknown: 1,
  });
});
