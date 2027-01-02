import { vi, it, expect, afterEach } from 'vitest';
import { GET } from '@/app/api/projects/[id]/export-space/route';
import { estimateExport } from '@/lib/export-space';
const { grant, get, probe, free, verify } = vi.hoisted(() => ({
  grant: vi.fn(),
  get: vi.fn(),
  probe: vi.fn(),
  free: vi.fn(),
  verify: vi.fn(),
}));
vi.mock('@/lib/auth-guard', () => ({ requireProjectAccess: grant }));
vi.mock('@/lib/db-driver', () => ({ getDbDriver: () => ({ get }) }));
vi.mock('@/lib/export-write', () => ({ availableForExport: free, exportEstimate: probe }));
vi.mock('@/lib/serve-file-sign', () => ({ resolveVerifiedServeFilePath: verify }));
const check = (r = '1080p') =>
  GET(new Request('http://localhost/?resolution=' + r), { params: Promise.resolve({ id: 'sample' }) });
afterEach(() => vi.resetAllMocks());
it('先查导出权限再查项目。非本地来源不发网络请求、不暴露地址', async () => {
  grant.mockResolvedValueOnce({ ok: false, status: 403 }).mockResolvedValue({ ok: true });
  expect((await check()).status).toBe(403);
  expect(grant.mock.calls[0].slice(1)).toEqual(['sample', 'export']);
  expect((await check('bad')).status).toBe(400);
  expect(get).not.toHaveBeenCalled();
  get.mockResolvedValueOnce({ persistent_url: 'https://fixture.invalid/remote' });
  expect((await check()).status).toBe(409);
  expect(probe).not.toHaveBeenCalled();
  expect(verify).not.toHaveBeenCalled();
});
it('只接受已校验的本地成片。估算与其他项目容量分离，额外副本单计', async () => {
  grant.mockResolvedValue({ ok: true });
  get.mockResolvedValue({ persistent_url: '/api/serve-file?path=fixture' });
  verify.mockReturnValueOnce(null).mockReturnValueOnce('package.json');
  expect((await check()).status).toBe(409);
  const plan = estimateExport(1024, 60, 1920 * 1080);
  probe.mockResolvedValue(plan);
  free.mockResolvedValue(plan.needed + 1);
  const res = await check();
  expect(res.headers.get('cache-control')).toContain('no-store');
  expect(await res.json()).toEqual({ budget: plan, room: true, withCopies: false });
  expect(probe).toHaveBeenCalledWith('package.json', 1920 * 1080);
  expect(get.mock.calls[0][1]).toEqual(['sample']);
});
