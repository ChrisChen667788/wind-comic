/**
 * GET/POST /api/usage/budget · v9.3.4 — 用户月预算护栏配置.
 *
 * GET  → { capCny, hardCapCny }  (null = 不设防)
 * POST { capCny?, hardCapCny? } → 仅修改提交的字段，null/空/0 清除→ 200 { capCny, hardCapCny }
 *
 * auth: getUserFromRequest; 未登录返回 401。
 */
import { NextResponse } from 'next/server';
import { getDbDriver } from '@/lib/db-driver';
import { getUserFromRequest } from '../../auth/lib';
import { accountMonthlyCeilingCny } from '@/lib/usage-quota';
import { getUserBudget } from '@/lib/budget-enforce';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function resolveUserId(request: Request): Promise<string | null> {
  const p = getUserFromRequest(request);
  return p?.sub ?? null; // v12.218:删回落首用户
}

function parseCny(v: unknown): number | null | undefined {
  if (v === null || v === '' || v === 0) return null;
  if (typeof v !== 'number' && typeof v !== 'string') return undefined;
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(v))) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || !Number.isSafeInteger(Math.round(n * 100))) return undefined;
  return n === 0 ? null : n;
}

export async function GET(request: Request) {
  const userId = await resolveUserId(request);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  return NextResponse.json(await getUserBudget(userId));
}

export async function POST(request: Request) {
  const userId = await resolveUserId(request);
  if (!userId) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  const invalid = () => NextResponse.json({ code: 'invalid_budget' }, { status: 400 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid();
  const hasCap = Object.hasOwn(body, 'capCny');
  const hasHard = Object.hasOwn(body, 'hardCapCny');
  if (!hasCap && !hasHard) return invalid();
  const cap = hasCap ? parseCny(body.capCny) : null;
  const hard = hasHard ? parseCny(body.hardCapCny) : null;
  if (cap === undefined || hard === undefined) return invalid();

  const driver = getDbDriver();
  const result = await driver.transaction(async tx => {
    const current = await tx.get<{ subscription_tier: string; budget_cap_cny: number | null; budget_hard_cap_cny: number | null }>(
      'SELECT subscription_tier, budget_cap_cny, budget_hard_cap_cny FROM users WHERE id = ?' +
        (driver.dialect === 'postgres' ? ' FOR UPDATE' : ''), [userId],
    );
    if (!current) return null;
    const nextCap = hasCap ? cap : current.budget_cap_cny;
    const nextHard = hasHard ? hard : current.budget_hard_cap_cny;
    const effective = nextCap ?? accountMonthlyCeilingCny(current.subscription_tier, userId);
    if (nextHard != null && (effective <= 0 || nextHard < effective)) return false;
    await tx.run('UPDATE users SET budget_cap_cny = ?, budget_hard_cap_cny = ? WHERE id = ?',
      [nextCap, nextHard, userId]);
    return getUserBudget(userId, tx);
  });
  if (result === null) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  if (result === false) return NextResponse.json({ code: 'budget_conflict' }, { status: 400 });
  return NextResponse.json(result);
}
