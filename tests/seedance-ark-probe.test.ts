/**
 * 方舟 Seedance 健康探针(v13.31):零成本 GET 一个不存在的任务号,只认「任务不存在」这一正向信号判绿。
 * 夹具抄的是 2026-12-18 的对照实验:按方舟格式转发的网关,真钥匙 400 task_not_exist、假钥匙 401;方舟官方假钥匙 401 AuthenticationError。
 */
import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/operator-access', () => ({ operatorAccess: async () => 200 }));
vi.mock('@/lib/auth-guard', () => ({ requireUser: () => ({ ok: true, userId: 'u-probe' }) }));
import { probeSeedanceArk, type ProbeResponse } from '@/lib/seedance-ark-probe';

const ENV = { SEEDANCE_ARK_API_KEY: 'k-test', SEEDANCE_ARK_BASE_URL: 'https://gw.example/api/v3' };
const fake = (r: ProbeResponse) => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  return { calls, fn: async (url: string, init: RequestInit) => { calls.push({ url, init }); return r; } };
};

describe('方舟 Seedance 健康探针', () => {
  it('只发 GET 查不存在的任务(不建任务、不花钱);回「任务不存在」→ 绿', async () => {
    const f = fake({ httpStatus: 400, body: JSON.stringify({ error: { code: 'task_not_exist', message: 'task_not_exist' } }) });
    const h = await probeSeedanceArk(f.fn, ENV);
    expect(h).toMatchObject({ id: 'seedance-ark', kind: 'video', status: 'ok' });
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].url).toBe('https://gw.example/api/v3/contents/generations/tasks/cgt-health-probe-not-exist');
    expect(f.calls[0].init.method).toBe('GET');
    expect(JSON.stringify(h), '探针结果不回传钥匙').not.toContain('k-test');
    const official = await probeSeedanceArk(fake({ httpStatus: 404, body: '{"error":{"code":"ResourceNotFound","message":"The specified task is not found"}}' }).fn, ENV);
    expect(official.status).toBe('ok');
  });
  it('**对照组**:假钥匙 401 → 鉴权错;额度 → 没额度;不存在的任务却回 200 / 别的 4xx → 不判绿;网络错 → down', async () => {
    expect((await probeSeedanceArk(fake({ httpStatus: 401, body: '{"error":{"code":"new_api_error"}}' }).fn, ENV)).status).toBe('auth_error');
    expect((await probeSeedanceArk(fake({ httpStatus: 401, body: '{"error":{"code":"AuthenticationError"}}' }).fn, ENV)).status).toBe('auth_error');
    expect((await probeSeedanceArk(fake({ httpStatus: 402, body: 'insufficient balance' }).fn, ENV)).status).toBe('out_of_credits');
    expect((await probeSeedanceArk(fake({ httpStatus: 200, body: '{"status":"succeeded"}' }).fn, ENV)).status).toBe('down');
    expect((await probeSeedanceArk(fake({ httpStatus: 400, body: '{"error":{"code":"InvalidParameter"}}' }).fn, ENV)).status).toBe('down');
    expect((await probeSeedanceArk(fake({ error: 'ECONNRESET' }).fn, ENV)).status).toBe('down');
  });
  it('没配:不发请求,标「未接入」', async () => {
    const f = fake({ httpStatus: 400, body: 'task_not_exist' });
    expect((await probeSeedanceArk(f.fn, {})).status).toBe('not_configured');
    expect((await probeSeedanceArk(f.fn, { SEEDANCE_ARK_API_KEY: 'your_key_here' })).status).toBe('not_configured');
    expect(f.calls).toEqual([]);
  });
  it('**健康页真接上了它**(真调接口):配了就探、结果在列表里、进整体判定;没配只列为未接入、不拖整体', async () => {
    const keys = ['SEEDANCE_ARK_API_KEY', 'SEEDANCE_ARK_BASE_URL', 'MOCK_ENGINES'] as const;
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      seen.push(String(url));
      if (String(url).includes('cgt-health-probe-not-exist')) return new Response(seedBody, { status: seedStatus });
      return new Response('{}', { status: 200 });
    }));
    let seedBody = '{"error":{"code":"task_not_exist"}}', seedStatus = 400;
    const call = async () => {
      const { GET } = await import('@/app/api/health/providers/route');
      const res = await GET(new NextRequest('http://localhost/api/health/providers?fresh=1'));
      return res.json() as Promise<{ overall: string; providers: Array<{ id: string; status: string }> }>;
    };
    try {
      process.env.MOCK_ENGINES = '0';
      process.env.SEEDANCE_ARK_API_KEY = 'k-test'; process.env.SEEDANCE_ARK_BASE_URL = 'https://gw.example/api/v3';
      const ok = await call();
      expect(ok.providers.find((p) => p.id === 'seedance-ark')?.status).toBe('ok');
      expect(seen.some((u) => u === 'https://gw.example/api/v3/contents/generations/tasks/cgt-health-probe-not-exist')).toBe(true);
      seedBody = '{"error":{"code":"AuthenticationError"}}'; seedStatus = 401;
      const bad = await call();
      expect(bad.providers.find((p) => p.id === 'seedance-ark')?.status).toBe('auth_error');
      expect(bad.overall, '配了 Seedance 它就是整片视频的第一档:钥匙坏了整体报红').toBe('critical');
      delete process.env.SEEDANCE_ARK_API_KEY;
      seen.length = 0;
      const none = await call();
      expect(none.providers.find((p) => p.id === 'seedance-ark')?.status).toBe('not_configured');
      expect(none.overall, '没配不拖整体(和配好时一样)').toBe(ok.overall);
      expect(ok.overall).not.toBe('critical');
      expect(seen.some((u) => u.includes('cgt-health-probe-not-exist')), '没配不发请求').toBe(false);
    } finally {
      vi.unstubAllGlobals();
      for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    }
  });
});
