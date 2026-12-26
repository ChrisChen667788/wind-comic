import { NextResponse } from 'next/server';
import { getUserFromRequest } from '@/app/api/auth/lib';
import { findUserById } from '@/lib/repos/user-repo';

/** Shared settings require a current admin session and a still-active database grant. */
export async function requireAdmin(request: Request): Promise<{ userId: string } | NextResponse> {
  const actor = getUserFromRequest(request);
  if (!actor?.sub) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (actor.role !== 'admin' || (await findUserById(actor.sub))?.role !== 'admin') {
    return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  }
  return { userId: actor.sub };
}

export async function operatorAccess(request: Request): Promise<number> {
  const result = await requireAdmin(request);
  return result instanceof NextResponse ? result.status : 200;
}
