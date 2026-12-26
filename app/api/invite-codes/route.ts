/**
 * /api/invite-codes  (admin only)
 *
 * GET  查询码列表（可筛选 status / source）
 * POST 批量生成码
 *
 * Auth: admin session + current account grant
 */
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/operator-access';
// v9.0.3: 走 invite-repo (async, 双驱动)
import { generateInviteCodes, listInviteCodes } from '@/lib/repos/invite-repo';
import type { InviteCode } from '@/types/agents';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const status = request.nextUrl.searchParams.get('status') || undefined;
  const source = request.nextUrl.searchParams.get('source') || undefined;
  const limit = Number(request.nextUrl.searchParams.get('limit') || 100);

  const codes = await listInviteCodes({
    status: status as InviteCode['status'] | undefined,
    source,
    limit: Number.isFinite(limit) ? limit : 100,
  });
  return NextResponse.json({ codes, total: codes.length });
}

export async function POST(request: Request) {
  const auth = await requireAdmin(request);
  if (auth instanceof NextResponse) return auth;

  const body = (await request.json().catch(() => ({}))) as {
    count?: number;
    source?: string;
  };
  const count = Math.min(Math.max(Number(body.count) || 1, 1), 100);

  const created = await generateInviteCodes(count, auth.userId, body.source);
  return NextResponse.json({ created, total: created.length }, { status: 201 });
}
