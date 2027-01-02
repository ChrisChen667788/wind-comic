import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/operator-access';
import { checkDeployment } from '@/lib/deployment-check';
import { getDbDriver } from '@/lib/db-driver';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
export async function GET(request: Request) {
  try {
    const actor = await requireAdmin(request);
    if (actor instanceof NextResponse) {
      actor.headers.set('Cache-Control', headers['Cache-Control']);
      return actor;
    }
    return NextResponse.json(await checkDeployment(getDbDriver()), { headers });
  } catch {
    return NextResponse.json({ error: 'check_unavailable' }, { status: 503, headers });
  }
}
