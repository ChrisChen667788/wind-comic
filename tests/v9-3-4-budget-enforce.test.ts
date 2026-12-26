/**
 * v9.3.4 — lib/budget-enforce 单测 (用户预算持久化 + 当月花费 + assertBudget 裁决).
 * 用真 SQLite 种 user(含 budget 列) + cost_log。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { db } from '@/lib/db';
import { getUserBudget, setUserBudget, monthSpentCny, assertBudget } from '@/lib/budget-enforce';
import { checkMonthlyQuota, accountMonthlyCeilingCny, tierMonthlyCeilingCny } from '@/lib/usage-quota';

const U = 'bg_test_user';
let _n = 0;

function seedUser() {
  db.prepare(
    `INSERT OR REPLACE INTO users (id, email, password_hash, name, role, created_at) VALUES (?,?,?,?,?,?)`,
  ).run(U, `${U}@x.com`, 'h', 'T', 'creator', new Date().toISOString());
}
function seedCost(cost: number, when: string) {
  db.prepare(
    `INSERT INTO cost_log (id, user_id, project_id, engine, resolution, duration_sec, cost_cny, metadata, created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(`bgc_${++_n}`, U, 'p', 'kling3', '720p', 5, cost, '{}', when);
}
function clean() {
  db.prepare('DELETE FROM cost_log WHERE user_id = ?').run(U);
  db.prepare('DELETE FROM users WHERE id = ?').run(U);
}

beforeEach(() => { clean(); seedUser(); });
afterEach(() => { clean(); });

describe('v9.3.4 · budget-enforce', () => {
  it('setUserBudget / getUserBudget 往返; 清除自设后回落订阅档位上限', async () => {
    await setUserBudget(U, { capCny: 100, hardCapCny: 150 });
    expect(await getUserBudget(U)).toEqual({ capCny: 100, hardCapCny: 150 });
    // v12.232 行为变更:清掉自设 cap 后**不再是"不设防"**,而是回落到订阅档位上限。
    // 旧断言(capCny: null)锁的其实是缺陷 —— 那正是「档位上限从不执法」的根因。
    // 测试用户是 free 档 → 回落 ¥5。
    await setUserBudget(U, { capCny: null });
    expect(await getUserBudget(U)).toEqual({ capCny: 5, hardCapCny: null });
    await setUserBudget(U, { capCny: 0 });
    expect((await getUserBudget(U)).capCny).toBe(5);
  });

  it('本机验收开关:月度配额查询这条路也只对那一个账号、只在 development 下放开', async () => {
    try {
      const normal = tierMonthlyCeilingCny('free');
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv('WIND_COMIC_LOCAL_BUDGET_TEST_USER_ID', U);
      expect((await checkMonthlyQuota(U, 'free')).unlimited).toBe(true);
      expect((await checkMonthlyQuota('someone_else', 'free')).unlimited).toBe(false);   // 别的账号不受影响
      expect(accountMonthlyCeilingCny('free', 'someone_else')).toBe(normal);
      expect(accountMonthlyCeilingCny('free', undefined)).toBe(normal);                  // 没有用户 id 时不放开
      vi.stubEnv('WIND_COMIC_LOCAL_BUDGET_TEST_USER_ID', '');
      expect(accountMonthlyCeilingCny('free', '')).toBe(normal);                         // 变量空着时,空 id 不会「相等」而放开
      vi.stubEnv('WIND_COMIC_LOCAL_BUDGET_TEST_USER_ID', U);
      for (const env of ['production', 'test']) {
        vi.stubEnv('NODE_ENV', env);
        expect(accountMonthlyCeilingCny('free', U), `NODE_ENV=${env} 时必须忽略这个开关`).toBe(normal);
        expect((await checkMonthlyQuota(U, 'free')).unlimited).toBe(false);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('limits the local budget policy to the configured existing development account', async () => {
    try {
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv('WIND_COMIC_LOCAL_BUDGET_TEST_USER_ID', U);
      expect((await assertBudget({ userId: U, pendingCostCny: 20 })).guard.level).toBe('none');
      await setUserBudget(U, { capCny: 8 });
      expect((await assertBudget({ userId: U, pendingCostCny: 20 })).allow).toBe(false);
      await setUserBudget(U, { capCny: null });
      vi.stubEnv('WIND_COMIC_LOCAL_BUDGET_TEST_USER_ID', 'missing_user');
      expect((await getUserBudget(U)).capCny).toBe(5);
      expect((await getUserBudget('missing_user')).capCny).toBe(5);
      vi.stubEnv('WIND_COMIC_LOCAL_BUDGET_TEST_USER_ID', U);
      vi.stubEnv('NODE_ENV', 'production');
      expect((await getUserBudget(U)).capCny).toBe(5);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('monthSpentCny 只算当月, 跨月不计', async () => {
    const now = new Date();
    seedCost(3, now.toISOString());
    seedCost(2, now.toISOString());
    seedCost(99, new Date(now.getFullYear() - 1, now.getMonth(), 1).toISOString()); // 去年同月
    expect(await monthSpentCny(U, now)).toBe(5);
  });

  it('assertBudget: 未自设预算 → 用档位上限裁决(free ¥5),零花费时 ok 放行', async () => {
    // v12.232:此前这里断言 level='none'(无上限、永远放行)—— 那是缺陷行为。
    // 现在 free 档回落 ¥5 上限,零花费自然 ok。
    const r = await assertBudget({ userId: U });
    expect(r.allow).toBe(true);
    expect(r.guard.level).toBe('ok');
  });

  it('v12.232: free 档未自设预算,花费超档位上限 → 真的被拦(档位上限首次具备执法力)', async () => {
    seedCost(20, new Date().toISOString());   // free 档上限 ¥5,花 ¥20
    const r = await assertBudget({ userId: U });
    expect(r.allow).toBe(false);
  });

  it('v12.232: 企业档(-1 无上限)仍不设防', async () => {
    db.prepare('UPDATE users SET subscription_tier = ? WHERE id = ?').run('enterprise', U);
    const r = await assertBudget({ userId: U });
    expect(r.guard.level).toBe('none');
    db.prepare('UPDATE users SET subscription_tier = ? WHERE id = ?').run('free', U);
  });

  it('assertBudget: 花费低于阈值 → ok 放行', async () => {
    await setUserBudget(U, { capCny: 100 });
    seedCost(30, new Date().toISOString());
    const r = await assertBudget({ userId: U });
    expect(r.allow).toBe(true);
    expect(r.guard.level).toBe('ok');
  });

  it('assertBudget: 当月已达硬上限(软=硬) → hard_block 拦', async () => {
    await setUserBudget(U, { capCny: 50 });
    seedCost(50, new Date().toISOString());
    const r = await assertBudget({ userId: U });
    expect(r.allow).toBe(false);
    expect(r.guard.level).toBe('hard_block');
  });

  it('assertBudget: pending 会越硬上限 → 拦', async () => {
    await setUserBudget(U, { capCny: 100, hardCapCny: 100 });
    seedCost(90, new Date().toISOString());
    const r = await assertBudget({ userId: U, pendingCostCny: 20 }); // 90+20=110 > 100
    expect(r.allow).toBe(false);
    expect(r.guard.projectedAfterCny).toBe(110);
  });
});

it('跨年首尾采用同一个自然月，次月首笔不提前占用额度', async () => {
  const { getMonthlyCostCny } = await import('@/lib/usage-quota');
  const start = new Date(2026, 11, 1);
  const end = new Date(2027, 0, 1);
  seedCost(1, start.toISOString());
  seedCost(2, new Date(end.getTime() - 1).toISOString());
  seedCost(9, end.toISOString());
  expect(await monthSpentCny(U, start)).toBe(3);
  expect(await getMonthlyCostCny(U, start)).toBe(3);
  expect((await assertBudget({ userId: U, pendingCostCny: 1 }, start)).allow).toBe(true);
  expect(await monthSpentCny(U, end)).toBe(9);
});
