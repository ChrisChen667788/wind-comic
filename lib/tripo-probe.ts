/**
 * lib/tripo-probe — Tripo 的零成本健康探针(v13.36):查一次账户余额,不建任务、不扣费。
 */
import { classifyHttp, isPlaceholder, type ProviderHealth } from './provider-health';
import { tripoBase, tripoKey, TRIPO_CN_BASE } from '@/services/tripo.service';
import type { ProbeFetch } from './seedance-ark-probe';
import { generationCredits } from './stage-model-generate';

const minimum = generationCredits('white', false);

export async function probeTripo(fetchFn: ProbeFetch, env: Record<string, string | undefined> = process.env): Promise<ProviderHealth> {
  const baseUrl = tripoBase(env), key = tripoKey(env);
  const base = { id: 'tripo', label: 'Tripo (3D 模型生成)', kind: 'image' as const, baseUrl };
  if (isPlaceholder(key)) return { ...base, status: 'not_configured', detail: '未接入 (可选) —— 配 TRIPO_API_KEY' };
  const t0 = Date.now();
  const r = await fetchFn(`${baseUrl}/account/balance`, { method: 'GET', headers: { Authorization: `Bearer ${key}` } });
  const latencyMs = Date.now() - t0;
  if (r.httpStatus === 200) {
    try {
      const reply = JSON.parse(r.body ?? '');
      const credits: unknown = reply?.data?.balance;
      if ((reply.code === undefined || reply.code === 0) &&
          typeof credits === 'number' && Number.isFinite(credits) && credits >= 0) {
        const measured = { ...base, latencyMs, balance: { tripoCredits: credits } };
        return credits < minimum
          ? { ...measured, status: 'out_of_credits', detail: `只剩 ${credits} 积分，文字白模至少需要 ${minimum} 积分` }
          : { ...measured, status: 'ok', detail: `余 ${credits} 积分` };
      }
    } catch { /* Do not include the upstream body in diagnostics. */ }
    return { ...base, status: 'down', latencyMs, detail: '余额响应格式异常，不能确认可用' };
  }
  const cls = classifyHttp(r);
  if (cls.status === 'auth_error' && baseUrl !== TRIPO_CN_BASE) return { ...base, ...cls, latencyMs, detail: `${cls.detail};中国站的密钥要把 TRIPO_BASE_URL 配成 ${TRIPO_CN_BASE}` };
  return { ...base, ...cls, latencyMs };
}
