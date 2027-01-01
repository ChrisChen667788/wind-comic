import { API_CONFIG } from '@/lib/config';
import { isGatewayOutOfCredits } from '@/lib/gateway-budget';
import { refsForEngine } from '@/lib/image-router';
import { frameChoice } from '@/lib/storyboard-text-purpose';
import { isDemoMode } from './demo-orchestrator';
import { glyphCandidates } from './qwen-glyph';

export function storyboardGlyph(refs: string[], layout: boolean, missing: number) {
  if (isDemoMode() || process.env.MOCK_ENGINES === '1')
    return frameChoice([], 0, '演示模式不调用字形引擎。可先导出字幕或字标。');
  if (layout) return frameChoice([], 0, '请先关闭草图锁，再选择画面内文字。');
  if (missing) return frameChoice([], 0, '有参考图未读到。请重新上传或移除后核对。');
  const gateway = API_CONFIG.qingyuntop;
  const canSeed = !!gateway.apiKey && process.env.IMAGE_SEEDREAM_DISABLE !== '1'
    && !isGatewayOutOfCredits(gateway.baseURL)
    && (!refs.length || (process.env.SEEDREAM_I2I_DISABLE !== '1' && refs.length <= 4
      && refsForEngine(refs, 'seedream').length === refs.length));
  return frameChoice(glyphCandidates(canSeed, !!refs.length), refs.length);
}
