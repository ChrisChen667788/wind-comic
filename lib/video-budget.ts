import { videoCharge } from './ark-video-usage';
import type { TaskBudget } from './task-budget';
import { HardBudgetError } from './production-limit';
import { VEO_SEGMENT_SEC } from './veo-scene-extension';

// Budgeted video workers run serially. Check each eligible attempt before dispatch.
// This is an estimate. The successful result is booked once, using returned usage when present.
export function checkVideoBudget(budget: TaskBudget, provider: string, requested: number) {
  if (process.env.MOCK_ENGINES === '1') return;
  const snapshot = budget.snapshot();
  if (snapshot.limitCny <= 0) return;
  const id = provider.toLowerCase();
  const seconds = Math.max(1, Math.ceil(requested || 5));
  const length = id.includes('kling')
    ? seconds > 10
      ? 15
      : seconds > 5
        ? 10
        : 5
    : id.includes('veo')
      ? Math.ceil(seconds / VEO_SEGMENT_SEC) * VEO_SEGMENT_SEC
      : id.includes('minimax')
        ? Math.max(6, seconds)
        : id === 'seedance-ark'
          ? Math.max(4, seconds)
          : id === 'ltx'
            ? Math.max(6, Math.ceil(seconds / 2) * 2)
            : seconds;
  const estimated = videoCharge(id, length).costCny;
  if (snapshot.state !== 'ok' || estimated > snapshot.remainingCny) throw new HardBudgetError();
}
