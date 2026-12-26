import { NextResponse } from 'next/server';
import { getDbDriver } from '@/lib/db-driver';
import { getUserFromRequest } from '../auth/lib';

export async function GET(request: Request) {
  const payload = getUserFromRequest(request);
  const userId = payload?.sub;
  const counts = await getDbDriver().get<{ projects: number | string; generations: number | string; cases: number | string }>(
    `SELECT (SELECT COUNT(*) FROM projects WHERE user_id = ?) AS projects,
            (SELECT COUNT(*) FROM generations WHERE user_id = ?) AS generations,
            (SELECT COUNT(*) FROM cases) AS cases`,
    [userId ?? null, userId ?? null],
  );
  const projects = Number(counts?.projects ?? 0);
  const generations = Number(counts?.generations ?? 0);
  const cases = Number(counts?.cases ?? 0);

  return NextResponse.json({ projects, generations, cases, uptime: Math.floor(process.uptime()) });
}
