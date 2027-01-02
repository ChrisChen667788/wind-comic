import { afterEach, it, vi, expect } from 'vitest';
import { NextResponse } from 'next/server';
import { supportSummary } from '@/lib/support-summary';
import { cleanSupportData, validGroups, type Group } from '@/lib/support-data';
import { getDbDriver } from '@/lib/db-driver';
import { POST } from '@/app/api/admin/diagnostics/route';
const grant = vi.hoisted(() => vi.fn());
vi.mock('@/lib/operator-access', () => ({ requireAdmin: grant }));
const db = getDbDriver();
const all: Group[] = ['version', 'counts', 'codes', 'events'];
const send = (body: unknown) =>
  POST(
    new Request('http://localhost/api/admin/diagnostics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
const marker = 'canary-' + crypto.randomUUID();
const signed = 'https://example.invalid/local-private.mp4?sig=' + marker;
const row = async (i: number, status: number, method: string, age = 0) => {
  await db.run(
    'INSERT INTO api_usage_events (id,provider,model,method,success,status_code,error_message,duration_ms,project_id,user_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    [
      String(i),
      marker,
      signed,
      method,
      0,
      status,
      'Bearer ' + marker + ' ' + signed + ' nobody@example.invalid',
      1300,
      marker,
      marker,
      new Date(Date.now() - age).toISOString(),
    ],
  );
};
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  grant.mockReset();
  await db.run('DELETE FROM api_usage_events WHERE provider=?', [marker]);
});
it('账号、临时访问凭据、签名地址、私有素材和自定义方法名不会出现在任何诊断组合中', async () => {
  await row(1, 429, 'generateImage');
  await row(2, 1026, signed);
  await row(3, 401, 'generateVideo', 48 * 3600000);
  await row(4, 502, 'generateVideo', -24 * 3600000);
  vi.stubEnv('MOCK_ENGINES', '0');
  grant.mockResolvedValue({ userId: marker });
  for (let i = 1; i <= 15; i++) {
    const selected = all.filter((_, n) => i & (1 << n));
    const r = await send(selected);
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toContain('no-store');
    const body = await r.json();
    expect(Object.keys(body)).toEqual(selected);
    expect(JSON.stringify(body)).not.toMatch(/canary-|Bearer|\.mp4|\.invalid|sig=|1026|401|502|@/);
    if (selected.includes('codes'))
      expect(body.codes).toEqual(
        expect.arrayContaining([
          { status: 429, count: 1 },
          { status: null, count: 1 },
        ]),
      );
    if (selected.includes('events'))
      expect(body.events).toEqual(
        expect.arrayContaining([
          { category: 'image', ok: false, elapsed: '1to10s' },
          { category: 'other', ok: false, elapsed: '1to10s' },
        ]),
      );
  }
});
it('不查未选择的字段，敏感明细列不进入查询，事件限制 20 行', async () => {
  for (let i = 0; i < 25; i++) await row(i, 503, 'other');
  const query = vi.spyOn(db, 'query'),
    get = vi.spyOn(db, 'get');
  expect(await supportSummary(db, ['version'])).toHaveProperty('version');
  expect(query).not.toHaveBeenCalled();
  expect(get).not.toHaveBeenCalled();
  const events = await supportSummary(db, ['events']);
  expect(events.events).toHaveLength(20);
  expect(query).toHaveBeenCalledTimes(1);
  expect(query.mock.calls[0][0]).not.toMatch(
    /error_message|project_id|user_id|provider|model|metadata|SELECT \*/i,
  );
  expect(get).not.toHaveBeenCalled();
});
it('客户端再按选择重建，丢弃未知字段和第三方意外增加的明细，拒绝自由文本', () => {
  expect(
    cleanSupportData({ codes: [{ status: null, count: 1, extra: marker }], extra: marker } as any, ['codes']),
  ).toEqual({ codes: [{ status: null, count: 1 }] });
  expect(() =>
    cleanSupportData({ events: [{ ok: true, elapsed: 'unknown', category: marker }] } as any, ['events']),
  ).toThrow();
  expect(() =>
    cleanSupportData({ version: { app: marker, node: 22, database: 'sqlite' } }, ['version']),
  ).toThrow();
  expect(validGroups(['constructor'])).toBe(false);
});
it.each([401, 403])('鉴权失败 %d 不返回账户明细也不查数据库', async (status) => {
  const query = vi.spyOn(db, 'query');
  grant.mockResolvedValue(NextResponse.json({ details: marker }, { status }));
  const response = await send(all);
  expect(response.status).toBe(status);
  expect(await response.text()).not.toContain(marker);
  expect(query).not.toHaveBeenCalled();
});
it('拒绝空选、重复、越界、演示模式和未知项。数据库异常只返回通用状态码', async () => {
  grant.mockResolvedValue({ userId: 'fixture' });
  vi.stubEnv('MOCK_ENGINES', '1');
  expect((await send(all)).status).toBe(403);
  vi.stubEnv('MOCK_ENGINES', '0');
  for (const value of [[], ['events', 'events'], ['extra'], ['a'.repeat(2048)], { events: true }])
    expect((await send(value)).status).toBe(400);
  vi.spyOn(db, 'query').mockRejectedValueOnce(Error(signed));
  const response = await send(all);
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain(marker);
});
