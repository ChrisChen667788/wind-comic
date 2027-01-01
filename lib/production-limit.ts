import { ARREARS_RE, DISCONTINUED_RE, PROVIDER_PERMISSION_RE, SATURATED_RE } from './quota-vocab.mjs';

export type ProductionLimit = 'budget' | 'quota' | 'rate' | 'unavailable';
export const limitAdvice: Record<ProductionLimit, string> = {
  budget: '已触及预算硬上限，停止调用。请减少镜头或时长，或核对账户与单次任务预算。',
  quota: '平台额度不足。请核对服务商余额和额度刷新时间，或选择有额度的引擎。',
  rate: '请求过于频繁。请降低并发，按平台提示的等待时间稍后再试。',
  unavailable: '当前引擎不可用。请检查型号、授权和服务状态，或选择其他可用引擎。',
};

function fields(value: unknown) {
  const data = value as {
    code?: unknown;
    status?: unknown;
    statusCode?: unknown;
    message?: unknown;
    error?: unknown;
    userMsg?: unknown;
    guard?: { level?: unknown };
  } | null;
  const message = [data?.userMsg, data?.message, data?.error, value].find(
    (v) => typeof v === 'string' && v.trim(),
  );
  return {
    code: data?.code,
    guard: data?.guard?.level,
    status: data?.status ?? data?.statusCode,
    message: typeof message === 'string' ? message : '',
  };
}

// A 402 from a vendor alone does not establish a user budget stop.
function hardStop(value: unknown) {
  const { code, guard, message } = fields(value);
  return (
    guard === 'hard_block' ||
    (typeof code === 'string' && /^(?:budget_exceeded|hard_budget|hard_block)$/i.test(code)) ||
    /任务预算暂停|预算硬上限|本月已达硬上限|本次预估.{0,48}将越过硬上限|\bbudget_exceeded\b/i.test(message)
  );
}

// Plugins can wrap a structured refusal in a transport error. Inspect one
// explicit envelope, never arbitrary fields or serialized upstream payloads.
function envelope(value: unknown) {
  const inner = (value as { error?: unknown } | null)?.error;
  return inner !== null && typeof inner === 'object' ? inner : undefined;
}

export function isHardBudget(value: unknown) {
  return hardStop(value) || hardStop(envelope(value));
}

function classify(value: unknown, http?: number): ProductionLimit | null {
  const { code, status, message } = fields(value);
  const sc = http ?? status;
  if (
    DISCONTINUED_RE.test(message) ||
    PROVIDER_PERMISSION_RE.test(message) ||
    (typeof code === 'string' && PROVIDER_PERMISSION_RE.test(code)) ||
    /^(?:PROVIDER_DISCONTINUED|ENGINE_UNAVAILABLE|model_unavailable|auth_failed)$/i.test(String(code))
  )
    return 'unavailable';
  if (
    ARREARS_RE.test(message) ||
    /\b(?:2056|insufficient_quota)\b|配额已满|额度已满/i.test(message) ||
    code === 'insufficient_quota' ||
    code === 'PROVIDER_ARREARS' ||
    code === 'exhausted'
  )
    return 'quota';
  if (
    sc === 429 ||
    /\b429\b|too many requests|rate.?limit|请求过于频繁|限流/i.test(message) ||
    code === 'rate_limited'
  )
    return 'rate';
  if (
    sc === 503 ||
    SATURATED_RE.test(message) ||
    code === 'saturated' ||
    /模型不可用|model not found|service unavailable/i.test(message)
  )
    return 'unavailable';
  return null;
}

export function productionLimit(value: unknown, http?: number): ProductionLimit | null {
  if (isHardBudget(value)) return 'budget';
  const outer = classify(value, http);
  const inner = classify(envelope(value));
  if (inner === 'quota' || outer === 'quota') return 'quota';
  return inner ?? outer;
}

export class HardBudgetError extends Error {
  readonly code = 'budget_exceeded';
  // Internal only. The public error payload is always rebuilt from the code.
  constructor(readonly completed: import('@/types/agents').VideoClip[] = []) {
    super(limitAdvice.budget);
  }
}

// Sanitize before propagating, including errors thrown by third-party plugins.
export function stopOnHardBudget(value: unknown) {
  if (isHardBudget(value)) throw new HardBudgetError();
}
