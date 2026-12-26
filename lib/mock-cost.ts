import { readArkSettings } from './ark-settings';
import { estimatePipelineCostCny, type CostEstimateInput } from './budget-estimate';

/**
 * The dispatchers now force the built-in demo providers before any custom,
 * shadow or fallback chain. Direct provider calls are blocked as well.
 * An installed live credential does not imply that a demo job can spend it.
 */
export function mockPipelineIsFree(): boolean {
  return process.env.MOCK_ENGINES === '1';
}

export function pipelineCostForBudget(input: CostEstimateInput = {}): number {
  if (!mockPipelineIsFree() && !input.videoProvider && readArkSettings()?.key) {
    input = { ...input, videoProvider: 'seedance-ark' };
  }
  return mockPipelineIsFree() ? 0 : estimatePipelineCostCny(input);
}
