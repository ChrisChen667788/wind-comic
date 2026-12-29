import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST } from '@/app/api/health/providers/route';

const grant = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth-guard', () => ({ requireUser: () => ({ ok: true, userId: 'member' }) }));
vi.mock('@/lib/operator-access', () => ({ operatorAccess: grant }));

const req = (live = false, confirmed = false, fresh = true) =>
  new NextRequest('http://localhost/api/health/providers' + (fresh ? '?fresh=1' : ''), {
    method: live ? 'POST' : 'GET', headers: confirmed ? { 'X-Confirm-Paid-Probes': 'yes' } : {},
  });
const calls = vi.fn(async (url: string, init: RequestInit) => {
  expect(init.redirect).toBe('error');
  if (url.endsWith('/account/balance')) return Response.json({ code:0, data:{balance:15.25} });
  if (url.includes('subscription')) return Response.json({ hard_limit_usd: 321 });
  return new Response('sensitive-upstream-text', { status: 401 });
});
beforeEach(() => {
  grant.mockResolvedValue(200);
  vi.stubEnv('MOCK_ENGINES', '0');
  for (const slot of ['OPENAI_API_KEY', 'MINIMAX_API_KEY', 'VECTORENGINE_API_KEY']) vi.stubEnv(slot, 'fixture-only');
  vi.stubEnv('VECTORENGINE_BASE_URL', 'https://example.invalid/private-gateway');
  vi.stubGlobal('fetch', calls);
});
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('refresh runs only queries, distinguishes untested models and never returns upstream errors or service addresses', async () => {
  const response = await GET(req());
  const report = await response.json();
  expect(calls).toHaveBeenCalled();
  expect(calls.mock.calls.every(([, init]) => (init.method ?? 'GET') === 'GET' && init.redirect === 'error')).toBe(true);
  expect(report.providers).toContainEqual(expect.objectContaining({ id: 'primary-llm', status: 'unchecked' }));
  expect(report.providers).toContainEqual(expect.objectContaining({ id: 'vectorengine', status: 'auth_error' }));
  expect(JSON.stringify(report)).not.toMatch(/private-gateway|sensitive-upstream-text|fixture-only/);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(JSON.stringify(report)).toContain('321');
  grant.mockResolvedValue(403);
  const cached = await (await GET(req(false, false, false))).json();
  expect(cached).toMatchObject({ admin: false, cached: true });
  expect(cached.providers.every((p: any) => !p.balance && !p.detail)).toBe(true);
});
it('requires an explicit confirmation from a current operator and never caches a paid result', async () => {
  expect((await POST(req(true))).status).toBe(403);
  grant.mockResolvedValue(403);
  expect((await POST(req(true, true))).status).toBe(403);
  expect(calls).not.toHaveBeenCalled();
  grant.mockResolvedValue(200);
  await GET(req());
  const live = await (await POST(req(true, true))).json();
  expect(calls.mock.calls.some(([url, init]) => url.includes('chat/completions') && init.method === 'POST')).toBe(true);
  expect(live.providers).toContainEqual(expect.objectContaining({ id: 'primary-llm', status: 'auth_error' }));
  const read = await (await GET(req(false, false, false))).json();
  expect(read.providers).toContainEqual(expect.objectContaining({ id: 'primary-llm', status: 'unchecked' }));
});
it('prevents live POST calls in demo mode even for administrators', async () => {
  vi.stubEnv('MOCK_ENGINES', '1');
  expect(await (await POST(req(true, true))).json()).toMatchObject({ overall: 'demo', providers: [] });
  expect(calls).not.toHaveBeenCalled();
});

it('strips server 3D credits from the cached report when the next reader is a member', async () => {
  // The timestamp can legitimately contain the same digits as the simulated balance.
  vi.useFakeTimers({ toFake: ['Date'] });
  const collision = '2026-12-29T19:40:15.253Z';
  vi.setSystemTime(new Date(collision));
  vi.stubEnv('TRIPO_API_KEY', 'fixture-only');
  const report = await (await GET(req())).json();
  expect(report.providers).toContainEqual(expect.objectContaining({ id:'tripo', balance:{tripoCredits:15.25} }));
  grant.mockResolvedValue(403);
  const member = await (await GET(req(false, false, false))).json();
  expect(member.cached).toBe(true);
  const { checkedAt, ...visible } = member;
  expect(checkedAt).toBe(collision);
  expect(visible.providers).toContainEqual(expect.objectContaining({ id: 'tripo', detail: '' }));
  for (const provider of visible.providers) expect(provider).not.toHaveProperty('balance');
  expect(JSON.stringify(visible)).not.toMatch(/tripoCredits|15\.25/);
});
