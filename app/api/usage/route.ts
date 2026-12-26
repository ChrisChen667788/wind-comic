import { NextResponse } from 'next/server';
import { getDbDriver } from '@/lib/db-driver';
import { classifyEngineCategory } from '@/lib/cost-attribution';
import { getUserFromRequest } from '../auth/lib';
import { getTierById, PRICING_TIERS } from '@/lib/pricing';

export async function GET(request: Request) {
  // v12.218:删回落首用户,无 token → 401(用量含订阅档等敏感信息)
  const payload = getUserFromRequest(request);
  if (!payload?.sub) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  const userId = payload.sub;

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();

  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();
  const db = getDbDriver();
  // generations 是旧版图片入口。制作管线按 cost_log 每次调用记一行，
  // 复用成本面板的分类，避免将配音、口型和 3D 模型算进视频。
  const range = [userId, monthStart, monthEnd];
  const [counts, events, subscription] = await Promise.all([
    db.get<{ projects: number; images: number; characters: number }>(
      `SELECT
       (SELECT COUNT(*) FROM projects WHERE user_id = ? AND created_at >= ? AND created_at < ?) AS projects,
       (SELECT COUNT(*) FROM generations WHERE user_id = ? AND created_at >= ? AND created_at < ? AND status = 'completed') AS images,
       (SELECT COUNT(*) FROM character_library WHERE user_id = ?) AS characters`,
      [...range, ...range, userId],
    ),
    db.query<{ engine: string; n: number }>(
      'SELECT engine, COUNT(*) AS n FROM cost_log WHERE user_id = ? AND created_at >= ? AND created_at < ? GROUP BY engine',
      range,
    ),
    db.get<{ tier_id: string; status: string; expires_at: string | null }>(
      'SELECT tier_id, status, expires_at FROM subscriptions WHERE user_id = ?', [userId],
    ),
  ]);
  // PostgreSQL COUNT 可能返回字符串。
  const projectsThisMonth = Number(counts?.projects ?? 0);
  const characterCount = Number(counts?.characters ?? 0);
  let imageGenerations = Number(counts?.images ?? 0);
  let videoGenerations = 0;
  for (const row of events) {
    const category = classifyEngineCategory(row.engine);
    if (category === 'video') videoGenerations += Number(row.n);
    if (category === 'image') imageGenerations += Number(row.n);
  }

  const tierId = subscription?.tier_id ?? 'free';
  const tier = getTierById(tierId) ?? PRICING_TIERS[0];

  return NextResponse.json({
    userId,
    month: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
    usage: {
      projectsThisMonth,
      videoGenerations,
      imageGenerations,
      characterCount,
    },
    subscription: {
      tierId,
      tierName: tier.name,
      status: subscription?.status ?? 'active',
      expiresAt: subscription?.expires_at ?? null,
    },
    limits: tier.limits,
  });
}
