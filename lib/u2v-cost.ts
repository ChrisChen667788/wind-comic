import { videoRatePerSec } from './budget-estimate';
import { recordCostLog } from './repos/cost-log-repo';

type Provider = 'minimax' | 'kling' | 'vidu';

export function videoAdmissionCny(duration: number, firstLast = false): number {
  // Kling professional may be used directly or as the fallback for a 15s video.
  const kling = firstLast || duration >= 10 ? Math.min(duration, 10) * videoRatePerSec('kling', 'pro') : 0;
  return Math.max(1.8, duration * 0.3, kling);
}

/** The duration is the segment submitted to the provider that returned the video.
 * No provider invoice or measured file duration is implied. */
export async function recordU2V(
  userId: string, source: 'u2v' | 'u2v-stream' | 'u2v-flf', requested: number,
  output: { provider: Provider; duration: number },
) {
  if (process.env.MOCK_ENGINES === '1') return;
  const { provider, duration } = output;
  const rate = videoRatePerSec(provider, provider === 'kling' ? 'pro' : 'std');
  const ok = await recordCostLog({
    userId, engine: 'video-' + provider, durationSec: duration, costCny: rate * duration,
    metadata: { source, estimated: true, requestedDurationSec: requested },
  });
  if (!ok) console.warn('[u2v] 生成完成，估算用量写入失败');
}
