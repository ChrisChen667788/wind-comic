import { API_CONFIG } from './config';

export const H3_IMAGE_TIMEOUT_MS = 600_000;

export function h3ImageSettings() {
  const { apiKey, baseURL, imageModel: model } = API_CONFIG.minimax;
  if (!apiKey || (model !== 'MiniMax-H3-Image' && model !== 'MiniMax-H3-Image-Highspeed')) return null;
  // The existing default base belongs to the China region.
  const base = baseURL === 'https://api.minimaxi.com' ? 'https://api.minimax.cn' : baseURL;
  if (base !== 'https://api.minimax.cn' && base !== 'https://api.minimax.io') return null;
  return { endpoint: `${base}/v1/images/generations`, editEndpoint: `${base}/v1/images/edits`, model, apiKey };
}

/**
 * 出图阶段的等待上限:启用了 H3 出图时,在原上限上加 H3 自己的 10 分钟。
 *
 * 为什么要加:官方文档写明服务端最多等 600 秒、客户端超时至少设 600 秒,而且**客户端断开后照样生成、
 * 照样按成功的图计费**。阶段计时器要是先到点,这张图就白付了钱还用不上。
 *
 * 编辑插件和文生图插件使用同一等待上限。未开编辑时，插件链主轮全失败后有一轮
 * 「丢掉参考图再试」(`dispatchImageGenerate`,v12.397),H3 会在那一轮出场。
 *
 * 为什么没设 PLUGIN_CHAIN_MODE 也加:H3 不在内置 provider 名单里,`withImagePlugin` 见到它可用
 * 就会把出图这一路提成 primary —— 这里不必再查一遍 mode。显式 off / shadow 时 H3 不会真出图,不加。
 */
export function imageStageTimeout(defaultMs: number): number {
  const mode = process.env.PLUGIN_CHAIN_MODE?.trim().toLowerCase();
  if (mode === 'off' || mode === 'shadow' || !h3ImageSettings()) return defaultMs;
  return defaultMs + H3_IMAGE_TIMEOUT_MS;
}
