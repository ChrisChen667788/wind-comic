import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/operator-access';
import { listCharactersByUser } from '@/lib/repos/character-repo';
import { readBodyCapped, persistAsset } from '@/lib/asset-storage';
import { maxFrameBytes, validatePlan, type RolePlan } from '@/lib/omni-cast';
import { isProjectAspect } from '@/lib/video-aspect';
import { omniConfigured, trialWithCast, InvalidTrialFrame } from '@/services/kling-omni.service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function reply(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

async function cast(userId: string) {
  const rows = await listCharactersByUser(userId);
  return rows.filter(r => r.user_id === userId).map(({ id, name }) => ({ id, name }));
}

export async function GET(request: Request) {
  const actor = await requireAdmin(request);
  if (actor instanceof NextResponse) return actor;
  return reply({ characters: await cast(actor.userId) });
}

export async function POST(request: Request) {
  const actor = await requireAdmin(request);
  if (actor instanceof NextResponse) return actor;
  if (process.env.MOCK_ENGINES === '1' || !omniConfigured()) return reply({ error: 'configuration' }, 409);
  const confirm = request.headers.get('X-Confirm-Kling-Trial');
  if (!['elements', 'frame'].includes(confirm ?? '') || request.headers.get('sec-fetch-site') === 'cross-site') {
    return reply({ error: 'confirmation' }, 409);
  }
  if (!request.body || request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return reply({ error: 'input' }, 400);
  }
  const limit = 4 * maxFrameBytes / 3 + 32768;
  if (Number(request.headers.get('content-length')) > limit) return reply({ error: 'size' }, 413);
  const bytes = await readBodyCapped(new Response(request.body), limit);
  if (!bytes) return reply({ error: 'size' }, 413);
  let body;
  try { body = JSON.parse(bytes.toString('utf8')); }
  catch { return reply({ error: 'input' }, 400); }
  if (!body || Object.keys(body).length !== 3 ||
      !isProjectAspect(body.aspect) || validatePlan(body.plan, true) || body.plan.mode !== confirm) {
    return reply({ error: 'input' }, 400);
  }
  const { frame, aspect, plan }: { frame: string; aspect: string; plan: RolePlan } = body;
  if (typeof frame !== 'string' || !/^data:image\/(?:png|jpeg);base64,/.test(frame) ||
      frame.length - frame.indexOf(',') - 1 > 4 * maxFrameBytes / 3) return reply({ error: 'frame' }, 400);
  if (plan.mode === 'elements') {
    const current = await cast(actor.userId);
    if (!plan.roles.every(r => current.some(c => c.id === r.id && c.name === r.name))) {
      return reply({ error: 'stale' }, 409);
    }
  }
  try {
    const url = await trialWithCast(frame, plan, aspect);
    const saved = await persistAsset(url, { ext: '.mp4' }).catch(() => null);
    return reply({ videoUrl: saved?.url || url });
  } catch (error) {
    if (error instanceof InvalidTrialFrame) return reply({ error: 'frame' }, 400);
    // An upstream task may already exist. Never re-submit or drop the elements.
    return reply({ error: 'unconfirmed' }, 502);
  }
}
