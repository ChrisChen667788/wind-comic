/**
 * 健康探针日志去重回归:容器每 30s 探一次 GET /api/health,路由里的
 * logOnChange 只在状态变化时打一行错误日志。已有测试覆盖各种原因代码,
 * 这里用同一模块实例的连续请求锁住状态切换:成功打底之后连续失败只记
 * 一行,恢复后再次失败再记一行。数据库与签名都用 mock,不连真实服务。
 *
 * 数据库正常用非 sqlite 方言的假驱动表示:跳过 sqlite 数据目录可写检查
 * (那条分支已有专门测试),让本文件只测日志去重这一件事。
 * 签名故障抛普通 Error(无标记),路由应归类为 auth_unavailable,
 * 且响应不能带出异常原文。
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

// 只出现在假异常里的哨兵串:响应里出现它就是泄漏原文。
const SECRET_DETAIL = 'sign exploded fixture-secret-detail-7f3a /private/health-fixture/path';

afterEach(() => {
  vi.doUnmock('@/app/api/auth/lib');
  vi.doUnmock('@/lib/db-driver');
  vi.resetModules();
  vi.restoreAllMocks();
});

describe('GET /api/health · 重复失败只记一行,恢复后再次失败再记一行', () => {
  it('成功 → 连续两次普通签名故障各回 503/auth_unavailable 但只记一行 → 恢复 → 再故障又记一行', async () => {
    const state = { failAuth: false, signCalls: 0, dbGets: 0 };

    vi.resetModules();
    vi.doMock('@/lib/db-driver', () => ({
      getDbDriver: () => ({
        dialect: 'postgres',
        get: async () => { state.dbGets++; return { ok: 1 }; },
      }),
    }));
    vi.doMock('@/app/api/auth/lib', () => ({
      signToken: () => {
        state.signCalls++;
        if (state.failAuth) throw new Error(SECRET_DETAIL);
        return 'fixture-token';
      },
    }));

    // 只统计健康探针自身的输出:spy 装在导入路由之前,计数时按 [health] 前缀过滤,
    // 别的模块在加载期或调用期的 console.error 不算进来。
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const healthLogCount = () =>
      errSpy.mock.calls.filter((c) => String(c[0]).startsWith('[health]')).length;

    try {
      const { GET } = await import('@/app/api/health/route');
      const hit = async () => {
        const res = await GET();
        const text = await res.text();
        return { status: res.status, text, body: JSON.parse(text) };
      };

      // 先成功一次:把模块级 lastLogged 置为 ok 状态,后续失败才算状态变化。
      state.failAuth = false;
      const ok1 = await hit();
      expect(ok1.status).toBe(200);
      expect(ok1.body).toEqual({ ok: true, checks: { db: 'ok', auth: 'ok' } });
      expect(healthLogCount()).toBe(0);

      // 连续失败两次:都回 503/auth_unavailable,只新增一条健康错误日志。
      state.failAuth = true;
      const fail1 = await hit();
      expect(fail1.status).toBe(503);
      expect(fail1.body).toEqual({ ok: false, checks: { db: 'ok', auth: 'fail' }, reasons: ['auth_unavailable'] });
      expect(fail1.text).not.toContain(SECRET_DETAIL);
      expect(fail1.text).not.toContain('sign exploded');
      expect(healthLogCount()).toBe(1);

      const fail2 = await hit();
      expect(fail2.status).toBe(503);
      expect(fail2.body).toEqual({ ok: false, checks: { db: 'ok', auth: 'fail' }, reasons: ['auth_unavailable'] });
      expect(fail2.text).not.toContain(SECRET_DETAIL);
      expect(fail2.text).not.toContain('sign exploded');
      expect(healthLogCount()).toBe(1);

      // 恢复一次:不记日志,但状态回到 ok。
      state.failAuth = false;
      const ok2 = await hit();
      expect(ok2.status).toBe(200);
      expect(ok2.body).toEqual({ ok: true, checks: { db: 'ok', auth: 'ok' } });
      expect(healthLogCount()).toBe(1);

      // 同样故障再发生:应再输出一条日志,响应仍不带异常原文。
      state.failAuth = true;
      const fail3 = await hit();
      expect(fail3.status).toBe(503);
      expect(fail3.body).toEqual({ ok: false, checks: { db: 'ok', auth: 'fail' }, reasons: ['auth_unavailable'] });
      expect(fail3.text).not.toContain(SECRET_DETAIL);
      expect(fail3.text).not.toContain('sign exploded');
      expect(healthLogCount()).toBe(2);

      // 窗口自证:五次探针真的都走了假数据库和假签名函数,不是误打真实链路变绿。
      expect(state.dbGets).toBe(5);
      expect(state.signCalls).toBe(5);
    } finally {
      errSpy.mockRestore();
      vi.doUnmock('@/app/api/auth/lib');
      vi.doUnmock('@/lib/db-driver');
      vi.resetModules();
    }
  });
});
