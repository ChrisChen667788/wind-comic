import { AsyncLocalStorage } from 'node:async_hooks';
import type { DbExecutor } from './db-driver';

// A claim increments attempts and no recovery path resets it. Carry the original
// generation even across asynchronous retries; never infer ownership from a fresh read.
const lease = new AsyncLocalStorage<{ id: string; attempts: number }>();
export function withWorkerLease<T>(job: { id: string; attempts: number }, run: () => Promise<T>) {
  return lease.run({ id: job.id, attempts: job.attempts }, run);
}
export async function workerStillOwns(db: DbExecutor) {
  const claim = lease.getStore();
  if (!claim) return true;
  return !!(await db.get("SELECT id FROM pipeline_jobs WHERE id=? AND state='running' AND attempts=?", [
    claim.id,
    claim.attempts,
  ]));
}
