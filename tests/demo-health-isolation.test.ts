import { it, vi, expect, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from '@/app/api/health/providers/route';
import { GET as scan, POST as change } from '@/app/api/health/model-scan/route';
const detect = vi.hoisted(() => vi.fn());
vi.mock('@/lib/model-scan', () => ({ scanLatestModels: detect, verifyChatModel: detect, MODULE_TARGETS: [] }));
vi.mock('@/lib/model-overrides', () => ({ applyModelOverride: detect, rollbackModelOverride: detect, listModelOverrides: detect }));
vi.mock('@/lib/auth-guard', () => ({ requireUser: () => ({ ok: true, userId: 'demo' }) }));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: () => ({ sub: 'demo', role: 'admin' }) }));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('demo never probes credentials or changes models, including forced refresh and admin actions', async () => {
  vi.stubEnv('MOCK_ENGINES', '1');
  for (const k of ['OPENAI_API_KEY', 'MINIMAX_API_KEY', 'SEEDANCE_ARK_API_KEY']) vi.stubEnv(k, 'example');
  vi.stubGlobal('fetch', detect);
  for (const query of ['', '?fresh=1']) {
    const response = await GET(new NextRequest('http://localhost/api/health/providers' + query));
    expect(await response.json()).toMatchObject({ overall: 'demo', providers: [] });
  }
  expect((await scan(new NextRequest('http://localhost/api/health/model-scan'))).status).toBe(403);
  for (const body of [{ apply: true }, { rollback: 'OPENAI_MODEL' }]) {
    const res = await change(new NextRequest('http://localhost/api/health/model-scan', { method: 'POST', body: JSON.stringify(body) }));
    expect(res.status).toBe(403);
  }
  expect(detect).not.toHaveBeenCalled();
});
