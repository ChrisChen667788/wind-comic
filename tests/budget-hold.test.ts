import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deferred } from './fixtures/deferred';
import { db } from '@/lib/db';
import { withBudgetHold } from '@/lib/budget-hold';
import { assertBudget, monthSpentCny } from '@/lib/budget-enforce';

const userId = 'hold-test';
const ids = [userId, userId + '-other'];
const held = () => db.prepare('SELECT amount_cny FROM budget_holds WHERE user_id=?').all(userId);
const tryHold = (amount: number, id = userId) => withBudgetHold(hold =>
  assertBudget({ userId: id, pendingCostCny: amount, hold }));

beforeEach(() => {
  for (const id of ids) {
    db.prepare(`INSERT INTO users(id,email,name,password_hash,role,created_at,budget_cap_cny)
      VALUES (?,?, 'budget','fixture','creator',?,1)`).run(id, id + '@example.invalid', new Date().toISOString());
  }
});
afterEach(() => {
  for (const table of ['budget_holds', 'cost_log', 'users']) {
    db.prepare(`DELETE FROM ${table} WHERE ${table === 'users' ? 'id' : 'user_id'} IN (?,?)`).run(...ids);
  }
});

describe('in-flight budget estimates', () => {
  it('allows only two simultaneous 0.45 requests against a cap of 1', async () => {
    const gate = deferred<void>();
    let arrived = 0;
    const results = await Promise.all(Array.from({ length: 8 }, () => withBudgetHold(async hold => {
      const verdict = await assertBudget({ userId, pendingCostCny: 0.45, hold });
      if (++arrived === 8) gate.resolve();
      await gate.promise;
      return verdict.allow;
    })));
    expect(results.filter(Boolean)).toHaveLength(2);
    expect(held()).toEqual([]);
  });

  it('updates one request estimate without counting itself twice or charging other users', async () => {
    await withBudgetHold(async hold => {
      for (const amount of [0.5, 0.85]) {
        expect((await assertBudget({ userId, pendingCostCny: amount, hold })).allow).toBe(true);
      }
      expect(held()).toEqual([{ amount_cny: 0.85 }]);
      expect((await tryHold(0.16)).allow).toBe(false);
      expect((await tryHold(1, ids[1])).allow).toBe(true);
      expect(await monthSpentCny(userId)).toBe(0);
      await expect(assertBudget({ userId: ids[1], pendingCostCny: 1, hold })).rejects.toThrow('scope');
    });
    expect((await tryHold(1)).allow).toBe(true);
  });

  it('holds the estimate until the producer finishes, even on a provider exception', async () => {
    const gate = deferred<void>();
    let producer!: Promise<void>;
    await withBudgetHold(async hold => {
      await assertBudget({ userId, pendingCostCny: 1, hold });
      producer = hold.run(async () => {
        await gate.promise;
        throw new Error('provider failed');
      });
    });
    expect((await tryHold(0.01)).allow).toBe(false);
    gate.resolve();
    await expect(producer).rejects.toThrow('provider failed');
    expect(held()).toEqual([]);
  });

  it('reaps abandoned estimates and honors the settled monthly ledger', async () => {
    db.prepare('INSERT INTO budget_holds VALUES (?,?,1,?)').run('abandoned', userId, new Date(0).toISOString());
    db.prepare("INSERT INTO cost_log(id,user_id,engine,resolution,cost_cny,created_at) VALUES (?,?, 'image','',0.7,?)")
      .run('hold-charge', userId, new Date().toISOString());
    expect((await tryHold(0.3)).allow).toBe(true);
    expect((await tryHold(0.31)).allow).toBe(false);
    expect(held()).toEqual([]);
  });
});
