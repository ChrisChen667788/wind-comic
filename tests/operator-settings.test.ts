import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST } from '@/app/api/health/model-scan/route';

const fns = vi.hoisted(() => ({
  session: vi.fn(), account: vi.fn(), list: vi.fn(), scan: vi.fn(), rollback: vi.fn(), apply: vi.fn(),
}));
vi.mock('@/app/api/auth/lib', () => ({ getUserFromRequest: fns.session }));
vi.mock('@/lib/repos/user-repo', () => ({ findUserById: fns.account }));
vi.mock('@/lib/model-overrides', () => ({ listModelOverrides: fns.list, rollbackModelOverride: fns.rollback, applyModelOverride: fns.apply }));
vi.mock('@/lib/model-scan', () => ({ scanLatestModels: fns.scan, MODULE_TARGETS: [{ module: 'primary-llm', envKey: 'OPENAI_MODEL' }] }));
const req = (body?: object) => new NextRequest('http://localhost/api/health/model-scan', {
  method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
beforeEach(() => {
  vi.stubEnv('MOCK_ENGINES', '0');
  fns.session.mockReturnValue({ sub: 'operator', role: 'admin' });
  fns.account.mockResolvedValue({ role: 'admin' });
  fns.scan.mockResolvedValue({ results: [] });
  fns.list.mockResolvedValue([]);
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it.each([
  [null, null, 401], ['user', 'user', 403], ['admin', 'user', 403], ['admin', null, 403],
] as const)('blocks scan, apply and rollback for session %s with grant %s', async (session, grant, status) => {
  fns.session.mockReturnValue(session && { sub: 'u', role: session });
  fns.account.mockResolvedValue(grant && { role: grant });
  expect((await GET(req())).status).toBe(status);
  expect((await POST(req({ apply: true }))).status).toBe(status);
  expect((await POST(req({ rollback: 'OPENAI_MODEL' }))).status).toBe(status);
  for (const f of [fns.list, fns.scan, fns.rollback, fns.apply]) expect(f).not.toHaveBeenCalled();
});
it('permits operator listing and limits rollback to known model slots', async () => {
  const report = await GET(req());
  expect(report.status).toBe(200);
  expect(report.headers.get('cache-control')).toContain('no-store');
  expect((await POST(req({ rollback: 'UNRELATED' }))).status).toBe(400);
  expect(fns.rollback).not.toHaveBeenCalled();
  expect((await POST(req({ rollback: 'OPENAI_MODEL' }))).status).toBe(200);
  expect(fns.rollback).toHaveBeenCalledOnce();
});
