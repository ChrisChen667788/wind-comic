import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/operator-access';
import { validId } from '@/lib/media-review';
import { reviewMedia, ReviewBlocked, type ReviewAction } from '@/lib/media-review-store';
import { readHandoffBody } from '@/lib/handoff-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status: number) => NextResponse.json({ error }, { status, headers });
async function read(request: Request): Promise<ReviewAction | null> {
  if (
    request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json' ||
    request.headers.get('x-wc-review') !== '1'
  )
    return null;
  try {
    const data = JSON.parse((await readHandoffBody(request, 1024)).toString('utf8'));
    if (data?.action === 'scan' && Object.keys(data).length === 1) return { action: 'scan' };
    if (
      ['confirm', 'hold', 'restore'].includes(data?.action) &&
      validId(data.token) &&
      validId(data.id) &&
      Object.keys(data).length === 3
    )
      return data;
  } catch {}
  return null;
}
export async function POST(request: Request) {
  try {
    const actor = await requireAdmin(request);
    if (actor instanceof NextResponse) {
      actor.headers.set('Cache-Control', headers['Cache-Control']);
      return actor;
    }
    if (process.env.MOCK_ENGINES === '1') return fail('unavailable', 403);
    const action = await read(request);
    if (!action) return fail('invalid', 400);
    return NextResponse.json(await reviewMedia(actor.userId, action), { headers });
  } catch (err) {
    if (err instanceof ReviewBlocked) {
      return fail(
        err.reason,
        err.reason === 'changed'
          ? 409
          : err.reason === 'busy'
            ? 423
            : err.reason === 'unsupported'
              ? 422
              : 503,
      );
    }
    return fail('unavailable', 503);
  }
}
