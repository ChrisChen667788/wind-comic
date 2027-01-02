import { it, expect, afterEach, vi } from 'vitest';
import { NextResponse } from 'next/server';
import { POST } from '@/app/api/admin/media-review/route';
import { ReviewBlocked } from '@/lib/media-review-store';
const { grant, review } = vi.hoisted(() => ({ grant: vi.fn(), review: vi.fn() }));
vi.mock('@/lib/operator-access', () => ({ requireAdmin: grant }));
vi.mock('@/lib/media-review-store', async (original) => ({
  ...(await original<typeof import('@/lib/media-review-store')>()),
  reviewMedia: review,
}));
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});
const post = (data: unknown, mark = true) =>
  POST(
    new Request('http://localhost/api/admin/media-review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(mark ? { 'X-WC-Review': '1' } : {}) },
      body: JSON.stringify(data),
    }),
  );
it.each([401, 403])('权限不足时不接触文件 %d', async (status) => {
  grant.mockResolvedValue(NextResponse.json({}, { status }));
  expect((await post({ action: 'scan' })).status).toBe(status);
  expect(review).not.toHaveBeenCalled();
});
it('演示模式、跨站表单、额外路径和超限请求不触发扫描', async () => {
  grant.mockResolvedValue({ userId: 'owner' });
  vi.stubEnv('MOCK_ENGINES', '1');
  expect((await post({ action: 'scan' })).status).toBe(403);
  vi.stubEnv('MOCK_ENGINES', '0');
  expect((await post({ action: 'scan' }, false)).status).toBe(400);
  for (const body of [
    { action: 'scan', dir: '/tmp' },
    { action: 'confirm', id: '../media' },
    { action: 'purge' },
    'x'.repeat(2048),
  ])
    expect((await post(body)).status).toBe(400);
  expect(review).not.toHaveBeenCalled();
});
it('确认绑定会话，旧计划清空，报错不回显服务器路径', async () => {
  vi.stubEnv('MOCK_ENGINES', '0');
  grant.mockResolvedValue({ userId: 'owner' });
  const act = { action: 'confirm', id: 'a'.repeat(64), token: 'b'.repeat(64) };
  review
    .mockRejectedValueOnce(new ReviewBlocked('changed'))
    .mockRejectedValueOnce(Error('/private/forbidden'))
    .mockResolvedValueOnce({ id: act.id });
  expect((await post(act)).status).toBe(409);
  expect(review).toHaveBeenCalledWith('owner', act);
  const response = await post(act);
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain('/private/');
  expect((await post(act)).headers.get('cache-control')).toContain('no-store');
});
