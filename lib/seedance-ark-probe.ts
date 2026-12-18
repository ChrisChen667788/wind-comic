/**
 * lib/seedance-ark-probe — 方舟 Seedance 的零成本健康探针(v13.31)。
 *
 * 只发一个 GET:查一个**不存在的任务号**。查询接口不建任务、不扣费。
 * 2026-12-18 对照实验(同一个按方舟格式转发的网关,同一个不存在的任务号):
 *   真钥匙 → 400 task_not_exist;假钥匙 → 401。方舟官方地址配假钥匙 → 401 AuthenticationError。
 * 判绿**只认正向信号**:上游明确说「任务不存在 / 找不到」(说明钥匙过了鉴权、查询接口认得这个路径)。
 * 401/403、额度、限流、5xx、读不懂的回复 —— 一律不判绿,原文照登。
 * 余额查不到(方舟和网关都没有统一的余额接口),所以「绿」只代表钥匙和地址对,不代表还有额度。
 */
import { classifyHttp, isPlaceholder, type ProviderHealth } from './provider-health';
import { seedanceArkBase, seedanceArkKey, seedanceArkModel } from '@/services/seedance-ark.service';

export type ProbeResponse = { httpStatus?: number; body?: string; error?: string };
export type ProbeFetch = (url: string, init: RequestInit) => Promise<ProbeResponse>;

const NOT_FOUND_RE = /task[_ ]?not[_ ]?exist|not[_ ]?found|notfound|does not exist|不存在/i;

export async function probeSeedanceArk(fetchFn: ProbeFetch, env: Record<string, string | undefined> = process.env): Promise<ProviderHealth> {
  const baseUrl = seedanceArkBase(env);
  const base = { id: 'seedance-ark', label: `方舟 Seedance (视频 · ${seedanceArkModel(env)})`, kind: 'video' as const, baseUrl };
  const key = seedanceArkKey(env);
  if (!key || isPlaceholder(key)) return { ...base, status: 'not_configured', detail: '未接入 (可选) —— 配 SEEDANCE_ARK_API_KEY' };
  const t0 = Date.now();
  const r = await fetchFn(`${baseUrl}/contents/generations/tasks/cgt-health-probe-not-exist`, { method: 'GET', headers: { Authorization: `Bearer ${key}` } });
  const latencyMs = Date.now() - t0;
  if ((r.httpStatus === 400 || r.httpStatus === 404) && NOT_FOUND_RE.test(r.body || '')) {
    return { ...base, status: 'ok', latencyMs, detail: '钥匙和地址可用(查询接口回「任务不存在」;额度查不到,以账单为准)' };
  }
  const cls = classifyHttp(r);
  // 不存在的任务号却回 200 / 别的 4xx:读不懂,不判绿
  if (cls.status === 'ok' || (r.httpStatus && r.httpStatus >= 400 && r.httpStatus < 500 && !['auth_error', 'out_of_credits'].includes(cls.status))) {
    return { ...base, status: 'down', latencyMs, detail: `回复读不懂(HTTP ${r.httpStatus}),不能确认可用:${(r.body || '').slice(0, 120)}` };
  }
  return { ...base, ...cls, latencyMs };
}
