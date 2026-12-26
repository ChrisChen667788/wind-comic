/** Guard direct generation calls that bypass the mock provider dispatcher. */
export function requireLiveEngine(): void {
  if (process.env.MOCK_ENGINES === '1') {
    throw new Error('演示模式不调用真实引擎 (MOCK_ENGINES=1)');
  }
}
