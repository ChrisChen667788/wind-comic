import { randomUUID } from 'node:crypto';
import { getDbDriver } from './db-driver';

// Keep only an estimate, never a charge. A dead process cannot lock an account indefinitely.
const LEASE_MS = 15 * 60_000;

export class BudgetHold {
  readonly id = randomUUID();
  private refs = 0;
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;
  private user?: string;

  expiresAt(now: Date) {
    return new Date(now.getTime() + LEASE_MS).toISOString();
  }

  bind(userId: string) {
    if (this.closed || !this.refs || !userId || (this.user && this.user !== userId)) {
      throw new Error('Invalid budget reservation scope');
    }
    this.user = userId;
  }

  activate() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      const now = new Date();
      void getDbDriver().run(
        'UPDATE budget_holds SET expires_at = ? WHERE id = ? AND expires_at > ?',
        [this.expiresAt(now), this.id, now.toISOString()],
      ).catch(() => console.warn('[budget] 无法续期，预留将自动过期'));
    }, LEASE_MS / 3);
    this.timer.unref?.();
  }

  // Transfer the reservation before dispatch. A restart or tab close must not release it.
  async transfer(jobId: string, expires: Date) {
    if (!this.timer || this.closed || !this.user) throw new Error('Inactive budget reservation');
    const result = await getDbDriver().run(
      'UPDATE budget_holds SET id = ?, expires_at = ? WHERE id = ? AND user_id = ? AND expires_at > ?',
      [jobId, expires.toISOString(), this.id, this.user, new Date().toISOString()],
    );
    if (result.changes !== 1) throw new Error('Budget reservation expired');
    clearInterval(this.timer);
    this.timer = undefined;
  }

  // A streaming handler may return its Response before the provider finishes.
  // Count the producer as an owner until it settles, even if the reader cancels.
  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.closed) throw new Error('Budget reservation already closed');
    this.refs++;
    try {
      return await work();
    } finally {
      if (--this.refs === 0) {
        this.closed = true;
        if (this.timer) {
          clearInterval(this.timer);
          await getDbDriver().run('DELETE FROM budget_holds WHERE id = ?', [this.id])
            .catch(() => console.warn('[budget] 释放失败，预留将自动过期'));
        }
      }
    }
  }
}

export function withBudgetHold<T>(work: (hold: BudgetHold) => Promise<T>): Promise<T> {
  const hold = new BudgetHold();
  return hold.run(() => work(hold));
}
