/**
 * GET /api/runtime/readiness (v10.1.2) — 媒体引擎演示模式就绪度。
 *
 * 聚合各 provider 注册表的 available()(图像/视频/TTS)+ lipSyncEngineConfigured()(口型,
 * v10.1.0 起本地 2D 零配置默认可用)→ computeReadiness → { engines, demoMode, ... }。
 * 仅读 env 经各 provider 的 available() 判定,绝不回传密钥。前端「演示模式」提示消费此端点。
 */
import { NextResponse } from 'next/server';
import { listImageProviders } from '@/lib/image-providers/registry';
import '@/lib/image-providers/builtins'; // 副作用:注册内置图像 provider
import { videoChainPrimary } from '@/lib/plugin-chain-router';
import { selectProviders, listVideoProviders } from '@/lib/video-providers/registry';
import '@/lib/video-providers/builtins'; // 副作用:注册内置视频 provider
import { listTTSProviders } from '@/lib/tts-providers/registry';
import '@/lib/tts-providers/builtins'; // 副作用:注册内置 TTS provider
import { lipSyncEngineConfigured } from '@/lib/lipsync-providers';
import { computeReadiness, computeStorageReadiness } from '@/lib/engine-readiness';
import { API_CONFIG } from '@/lib/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function anyAvailable(list: Array<{ available: () => boolean }>): boolean {
  return list.some((p) => {
    try {
      return p.available();
    } catch {
      return false;
    }
  });
}

export async function GET() {
  // v10.5.1: LLM 探测与 orchestrator hasLLM 同源语义(含 MOCK_ENGINES 全封闭 = 模板剧本,如实标占位)
  const llm =
    !!API_CONFIG.openai.apiKey &&
    !API_CONFIG.openai.apiKey.startsWith('your_') &&
    process.env.MOCK_ENGINES !== '1';
  const report = computeReadiness({
    llm,
    image: anyAvailable(listImageProviders()),
    video: anyAvailable(listVideoProviders()),
    tts: anyAvailable(listTTSProviders()),
    lipsync: lipSyncEngineConfigured(),
  });
  // v10.4.0: mock 引擎开关回显 —— journey e2e 据此判断 dev server 是否以 MOCK_ENGINES=1 启动
  const mock = process.env.MOCK_ENGINES === '1';
  let videoPriority = mock ? 'demo' : 'legacy';
  // 只返回内置引擎的公开名称。自定义插件名称、地址与 ID 均不回显。
  const labels = new Map(Object.entries({
    'seedance-ark': 'Seedance（方舟）', seedance: 'Seedance', 'minimax-video': 'MiniMax',
    veo: 'Veo', kling: '可灵', selfhost: '自托管', 'grok-imagine': 'Grok',
    'qyt-vidu': 'Vidu', vidu: 'Vidu', wan: '万相', ltx: 'LTX',
  }));
  let videoOrder: string[] = [];
  if (!mock && await videoChainPrimary()) {
    videoPriority = 'registry';
    try {
      const chain = selectProviders({ hasFirstFrame: true, hasLastFrame: false, hasSubjectReference: false });
      if (chain[0]?.id === 'seedance-ark') videoPriority = 'seedance-ark';
      videoOrder = chain.map(provider => labels.get(provider.id) ?? '其他插件');
    } catch { /* 单个插件配置异常时不承诺具体顺序 */ }
  }
  return NextResponse.json({ ...report, videoPriority, videoOrder, mockEngines: process.env.MOCK_ENGINES === '1', storage: computeStorageReadiness() }); // v12.76 存储就绪度
}
