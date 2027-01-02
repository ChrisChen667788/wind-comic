import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/operator-access';
import { readHandoffBody } from '@/lib/handoff-request';
import { getDbDriver } from '@/lib/db-driver';
import { validGroups } from '@/lib/support-data';
import { supportSummary } from '@/lib/support-summary';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const reply = (code: number, data: object = {}) =>
  NextResponse.json(data, { status: code, headers: { 'Cache-Control': 'private, no-store' } });
export async function POST(request: Request) {
  try {
    const actor = await requireAdmin(request);
    if (actor instanceof NextResponse) return reply(actor.status);
    if (process.env.MOCK_ENGINES === '1') return reply(403);
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply(400);
    let list: unknown;
    try {
      list = JSON.parse((await readHandoffBody(request, 1024)).toString('utf8'));
    } catch {
      return reply(400);
    }
    if (!validGroups(list)) return reply(400);
    return reply(200, await supportSummary(getDbDriver(), list));
  } catch {
    return reply(503);
  }
}
