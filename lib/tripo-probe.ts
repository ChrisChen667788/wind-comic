/**
 * lib/tripo-probe — Tripo 的零成本健康探针(v13.36):查一次账户余额,不建任务、不扣费。
 */
import { classifyHttp, isPlaceholder, type ProviderHealth } from './provider-health';
import { tripoBase, tripoKey, TRIPO_CN_BASE } from '@/services/tripo.service';
import type { ProbeFetch } from './seedance-ark-probe';

/** 低于这么多积分就提醒:够不够再做一件带贴图的 */
const LOW_CREDITS = 20;

export async function probeTripo(fetchFn: ProbeFetch, env: Record<string, string | undefined> = process.env): Promise<ProviderHealth> {
  const baseUrl = tripoBase(env), key = tripoKey(env);
  const base = { id: 'tripo', label: 'Tripo (3D 模型生成)', kind: 'image' as const, baseUrl };
  if (isPlaceholder(key)) return { ...base, status: 'not_configured', detail: '未接入 (可选) —— 配 TRIPO_API_KEY' };
  const t0 = Date.now();
  const r = await fetchFn(`${baseUrl}/account/balance`, { method: 'GET', headers: { Authorization: `Bearer ${key}` } });
  const latencyMs = Date.now() - t0;
  let balance: unknown;
  try { balance = JSON.parse(r.body || '')?.data?.balance; } catch { /* 不是 JSON */ }
  if (r.httpStatus === 200 && typeof balance === 'number') {
    return balance < LOW_CREDITS
      ? { ...base, status: 'out_of_credits', latencyMs, detail: `只剩 ${balance} 积分,做一件带贴图的模型要 20` }
      : { ...base, status: 'ok', latencyMs, detail: `余 ${balance} 积分` };
  }
  const cls = classifyHttp(r);
  if (cls.status === 'auth_error' && baseUrl !== TRIPO_CN_BASE) return { ...base, ...cls, latencyMs, detail: `${cls.detail};中国站的密钥要把 TRIPO_BASE_URL 配成 ${TRIPO_CN_BASE}` };
  // 200 却没有余额:读不懂,不判绿
  if (cls.status === 'ok') return { ...base, status: 'down', latencyMs, detail: `回复读不懂,不能确认可用:${(r.body || '').slice(0, 120)}` };
  return { ...base, ...cls, latencyMs };
}
