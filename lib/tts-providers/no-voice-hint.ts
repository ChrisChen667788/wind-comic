/**
 * 有台词、却没有任何可用的配音服务时,给前端和日志的一句话。
 *
 * v13.25 之前,OpenAI 兼容语音端点只要有网关 key 就默认启用;那一版把它改成「显式设了 VE_TTS_MODEL 才启用」。
 * 于是「只配了网关 key、没配 MiniMax key」的部署升级后没有配音服务 —— 而剪辑那一步原本对这种情况一声不吭,
 * 成片就这么没了配音。这里把原因说出来,并且针对「有网关 key」的情况说清楚该设哪个变量。
 *
 * 纯函数:有配音服务、或全片没有台词时返回 ''。
 */
export function missingVoiceWarning(
  opts: { hasDialogue: boolean; ttsAvailable: boolean },
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (opts.ttsAvailable || !opts.hasDialogue) return '';
  const hasGatewayKey = !!(env.VECTORENGINE_API_KEY || env.KELING_API_KEY);
  const model = (env.VE_TTS_MODEL || '').trim();
  if (hasGatewayKey && !model) {
    return '🔇 本片没有配音:没有可用的配音服务。检测到网关 key,但 OpenAI 兼容语音端点现在要显式设置 VE_TTS_MODEL 才启用 —— 请配置 MINIMAX_API_KEY(默认配音),或把 VE_TTS_MODEL 设成网关仍在提供的语音型号。';
  }
  if (hasGatewayKey && model) {
    return `🔇 本片没有配音:VE_TTS_MODEL=${model} 已被厂商停服,这一档不再参与配音,而又没有别的配音服务 —— 请配置 MINIMAX_API_KEY,或把 VE_TTS_MODEL 换成网关仍在提供的型号。`;
  }
  return '🔇 本片没有配音:没有可用的配音服务 —— 请配置 MINIMAX_API_KEY(默认配音)。';
}
