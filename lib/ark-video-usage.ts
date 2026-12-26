import { estimateVideoCostCny, videoRateForProvider } from './repos/cost-log-repo';

export interface ArkUsage { model: string; resolution: string; completionTokens?: number; estCostCny?: number }

// 只传账单字段，不把任务地址、签名或整个响应写入日志。
export function arkUsage(result: ArkUsage): ArkUsage {
  const { model, resolution, completionTokens, estCostCny } = result;
  return { model, resolution,
    ...(Number.isSafeInteger(completionTokens) && completionTokens! > 0 ? { completionTokens } : {}),
    ...(Number.isFinite(estCostCny) && estCostCny! >= 0 ? { estCostCny } : {}),
  };
}

export function videoCharge(provider: string, seconds: number, reported?: ArkUsage) {
  const usage = provider === 'seedance-ark' && reported ? arkUsage(reported) : undefined;
  const costCny = usage?.estCostCny ?? estimateVideoCostCny(seconds, videoRateForProvider(provider));
  return { costCny, resolution: usage?.resolution, metadata: usage ? {
    model: usage.model, completionTokens: usage.completionTokens,
    pricingBasis: usage.estCostCny == null ? 'duration' : 'token-rate',
  } : {} };
}
