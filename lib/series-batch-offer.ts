import { createHash } from 'node:crypto';
import { pipelineCostForBudget } from './mock-cost';
import type { BatchRow, BatchOffer } from './series-batch-plan';

export function batchOffer(rows: BatchRow[]): BatchOffer {
  const queue = process.env.PIPELINE_QUEUE === '1';
  const parallel = queue
    ? 1
    : Math.max(1, Math.min(16, Math.floor(Number(process.env.SERIES_CONCURRENCY) || 1)));
  const unitCents = Math.round(pipelineCostForBudget({}) * 100);
  const revision = createHash('sha256')
    .update(
      JSON.stringify([
        unitCents,
        parallel,
        queue,
        rows.map((r) => [r.id, r.episode_number, r.status, r.title]),
      ]),
    )
    .digest('hex');
  return { revision, queue, parallel, unitCents };
}
