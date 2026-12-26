import { NextResponse } from 'next/server';
import { getUserFromRequest } from '../../auth/lib';
import { findUserById } from '@/lib/repos/user-repo';
import { arkDestinations, readArkSettings, saveArkSettings, settingsEnabled } from '@/lib/ark-settings';
import { safeFetch } from '@/lib/ssrf-guard';
import { probeSeedanceArk } from '@/lib/seedance-ark-probe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const reply = (status: number, body: object = {}) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function guard(req: Request) {
  const actor = getUserFromRequest(req);
  if (!actor) return reply(401);
  if (actor.role !== 'admin' || (await findUserById(actor.sub))?.role !== 'admin') return reply(403);
  if (!settingsEnabled()) return reply(403);
  return null;
}

export async function GET(req: Request) {
  const denial = await guard(req);
  if (denial) return denial;
  const current = readArkSettings();
  return reply(200, { choices: arkDestinations(), active: current?.key ? current.base : null, invalid: !!current && !current.key });
}

export async function POST(req: Request) {
  const denial = await guard(req);
  if (denial) return denial;
  if (req.headers.get('sec-fetch-site') === 'cross-site' || !req.headers.get('content-type')?.startsWith('application/json')) return reply(400);
  try {
    const body = await req.json();
    if (body?.action === 'restore') {
      saveArkSettings(null);
      return reply(200, { status: 'restored' });
    }
    if (!['check', 'save'].includes(body?.action) || !arkDestinations().includes(body.base) ||
      typeof body.key !== 'string' || !/^[!-~]{8,2048}$/.test(body.key) || body.key.startsWith('your_')) return reply(400);
    const result = await probeSeedanceArk(async (url, init) => {
      const res = await safeFetch(url, { ...init, signal: AbortSignal.timeout(10000) }, { maxRedirects: 0 });
      return { httpStatus: res.status, body: await res.text() };
    }, { SEEDANCE_ARK_API_KEY: body.key, SEEDANCE_ARK_BASE_URL: body.base });
    if (result.status !== 'ok') return reply(422, { status: result.status });
    if (body.action === 'save') saveArkSettings({ key: body.key, base: body.base });
    return reply(200, { status: body.action === 'save' ? 'saved' : 'ok' });
  } catch { return reply(503, { status: 'unavailable' }); }
}
