import { expect, it } from 'vitest';
import { centsFromText, planSeriesBatch } from '@/lib/series-batch-plan';
it('uses decimal cents and enforces a whole-episode boundary', () => {
  expect(['0', '0.01', '12.2', '09', '1e2', '0.005', '-1', '', '1000000.01'].map(centsFromText)).toEqual([
    0, 1, 1220, -1, -1, -1, -1, -1, -1,
  ]);
  const rows = ['draft', 'failed', 'completed', 'active'].map((status, i) => ({
    id: String(i),
    status,
    title: 'sample',
    episode_number: i + 1,
  }));
  const offer = { revision: 'test', unitCents: 210, parallel: 2, queue: false };
  const request = { revision: 'test', parallel: 1, ids: ['1', '0'], limitCents: 419 };
  const plan = planSeriesBatch(rows, offer, request, false);
  expect(plan?.selected).toEqual([rows[0]]);
  expect(plan?.deferred).toEqual([rows[1]]);
  expect(planSeriesBatch(rows, offer, { ...request, ids: ['2'] }, false)).toBeNull();
  expect(planSeriesBatch(rows, offer, { ...request, ids: ['2'] }, true)?.selected).toEqual([rows[2]]);
  expect(planSeriesBatch(rows, offer, { ...request, ids: ['3'] }, true)).toBeNull();
});
