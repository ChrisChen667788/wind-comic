/**
 * GET /api/usage/summary · v9.3.1 — 用量与成本可观测看板端点.
 *
 * 从 cost_log (双驱动) 取生成成本 → lib/cost-rollup 归集 →
 *   { cost: {totals, byEngine, byDay, byProject}, budget(当月), activeAlerts, failuresByProvider }
 *
 * scope: admin → 全量 (或 ?userId=); 创作者 → 限本人。未登录返回 401。
 * 过滤: ?days=(默认 30, 1..365) · ?projectId=。
 * 预算用「当前自然月」算 (线性预测月末才有意义), 与展示窗口分离。
 */
import { NextResponse } from 'next/server';
import { getDbDriver } from '@/lib/db-driver';
import { operatorAccess } from '@/lib/operator-access';
import { getUserFromRequest } from '../../auth/lib';
import { computeBudget } from '@/lib/cost-rollup';
import { stageCreditSummary } from '@/lib/repos/stage-credit-report';
import { usageRollup } from '@/lib/repos/usage-rollup-repo';
import { evaluateBudgetGuard } from '@/lib/budget-guard';
import { getUserBudget } from '@/lib/budget-enforce';
import { listActiveQuotaAlerts } from '@/lib/api-usage-tracker';
import { accountMonthlyCeilingCny, computeQuotaStatus } from '@/lib/usage-quota';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const payload = getUserFromRequest(request);
  const isAdmin = payload?.role === 'admin';
  if (isAdmin && (await operatorAccess(request)) !== 200) {
    return NextResponse.json({ message: 'Admin session expired' }, { status: 403 });
  }
  const userId = payload?.sub;
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 }); // v12.218:删回落首用户

  const driver = getDbDriver();
  const url = new URL(request.url);
  const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days')) || 30));
  const now = new Date();
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const projectId = (url.searchParams.get('projectId') || '').trim();
  // admin 可看全量 (scopeUserId=null) 或指定 userId; 创作者锁本人
  const personal = !isAdmin || url.searchParams.get('scope') === 'self';
  const scopeUserId = personal ? userId : (url.searchParams.get('userId') || null);
  // v9.3.4: 预算从服务端 (users 列) 读, 不再走 ?capCny
  const { capCny, hardCapCny } = scopeUserId
    ? await getUserBudget(scopeUserId) : { capCny: null, hardCapCny: null };

  // ── 展示窗口: cost_log 卷积 ──
  const filters = ['created_at >= ?', 'created_at <= ?'];
  const params = [since, now.toISOString()];
  if (scopeUserId) { filters.push('user_id = ?'); params.push(scopeUserId); }
  if (projectId) { filters.push('project_id = ?'); params.push(projectId); }
  const cost = await usageRollup(driver, { start: since, end: now.toISOString(), userId: scopeUserId, projectId });

  // Model library jobs belong to an account, not to an individual project.
  const modelCredits = projectId ? undefined : await stageCreditSummary(driver, since, now.toISOString(), scopeUserId);

  // Account budgets cover the entire local calendar month, independent of project filters.
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const monthly = await driver.get<{ total: string | number }>(
    `SELECT COALESCE(SUM(cost_cny),0) AS total FROM cost_log WHERE created_at >= ? AND created_at < ?${scopeUserId ? ' AND user_id = ?' : ''}`,
    [monthStart.toISOString(), nextMonth.toISOString(), ...(scopeUserId ? [scopeUserId] : [])],
  );
  const budget = computeBudget({
    spentCny: Math.round(Number(monthly?.total ?? 0) * 100) / 100,
    capCny,
    periodStartMs: monthStart.getTime(),
    nowMs: Date.now(),
    periodDays: daysInMonth,
  });

  // ── 预算护栏: 当月花费对软/硬上限裁决 (看板视角, 不含本次操作成本) ──
  const held = scopeUserId ? await driver.get<{ total: string | number }>(
    'SELECT COALESCE(SUM(amount_cny), 0) AS total FROM budget_holds WHERE user_id = ? AND expires_at > ?',
    [scopeUserId, now.toISOString()],
  ) : null;
  const reservedCny = Math.round(Number(held?.total ?? 0) * 100) / 100;
  const guard = evaluateBudgetGuard({ spentCny: budget.spentCny + reservedCny, capCny, hardCapCny });
  const availableCny = guard.hardCapCny == null ? null :
    Math.max(0, Math.round((guard.hardCapCny - budget.spentCny - reservedCny) * 100) / 100);

  // Provider incidents concern the deployment. Never expose them in an account report.
  const activeAlerts = isAdmin && !scopeUserId && !projectId
    ? await listActiveQuotaAlerts({ windowMs: 60 * 60 * 1000 }) : [];
  const failRows = (await driver.query(
    `SELECT provider, COUNT(*) AS failed FROM api_usage_events
       WHERE success = 0 AND ${filters.join(' AND ')} GROUP BY provider ORDER BY failed DESC`,
    params,
  )) as any[];
  const failuresByProvider = failRows.map((r) => ({ provider: r.provider, failed: Number(r.failed) || 0 }));

  // ── v12.223 用量护栏: 本月真实成本 vs 订阅档月度上限 (前端配额环) ──
  const tierRow = scopeUserId ? await driver.get<{ subscription_tier?: string }>(
    `SELECT subscription_tier FROM users WHERE id = ?`, [scopeUserId],
  ) : null;
  const tierId = tierRow?.subscription_tier || 'free';
  const ceiling = accountMonthlyCeilingCny(tierId, tierRow ? (scopeUserId || userId) : undefined);
  const quota = scopeUserId ? computeQuotaStatus(tierId, budget.spentCny, ceiling) : undefined;

  return NextResponse.json({
    scope: personal ? 'self' : scopeUserId ? 'admin:user' : 'admin:all',
    canViewAll: isAdmin,
    reservedCny, availableCny,
    window: { days, since },
    cost,
    modelCredits,
    budget,
    guard,
    quota,
    activeAlerts,
    failuresByProvider,
  });
}
