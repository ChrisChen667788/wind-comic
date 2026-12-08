// API 配置
import { normalizeBaseURL } from './base-url';

export const DEFAULT_FALLBACK_MODEL = 'MiniMax-M3.1-Flash';

/**
 * MiniMax 配音的默认型号。运行时(services/tts.service、services/minimax.service)和健康页探针共用这一个 ——
 * 此前运行时在 v12.211 升到了 speech-2.8-hd,健康页探针还在探 speech-02-hd:探的不是真在用的那个型号。
 */
export const DEFAULT_MINIMAX_TTS_MODEL = 'speech-2.8-hd';

/**
 * 视觉质检兜底(MiniMax 直连那一档)的默认型号 —— 必须能看图。
 * 原来是 `abab7-chat-preview`:MiniMax 现行型号表里已没有 abab 系列,2026-12-08 真调返回
 * 404「The model "abab7-chat-preview" is no longer available (2069)」。
 * 同一天用同样的请求形状(OpenAI 兼容、content 里带 image_url)真调 `MiniMax-M3.1-Flash`,4.2 秒正确描述了图片。
 * 和文本兜底(DEFAULT_FALLBACK_MODEL)分开两个名字:文本兜底以后换成不能看图的型号时,这里不该跟着坏。
 */
export const DEFAULT_VISION_FALLBACK_MODEL = 'MiniMax-M3.1-Flash';

/**
 * Seedream(经聚合网关调)的默认型号。原来的 `doubao-seedream-4-5-251128` 在火山方舟第十批下线里,
 * 2026-11-24 14:00 直接关停、不自动迁移,官方建议换成这一个。请求形状没变:官方文档写明它接受
 * `size` 为宽x高(总像素 ≥ 1280x720,我们发的三种尺寸都在范围内)、`image` 为单图或数组(最多 10 张)。
 * ⚠ 没有真调过:本机的网关账号额度已耗尽。网关若用别的名字挂它,设 IMAGE_SEEDREAM_MODEL 覆盖。
 */
export const DEFAULT_SEEDREAM_MODEL = 'doubao-seedream-5-0-pro-260628';

/**
 * OpenRouter 兜底档的默认文本型号。原来的 `anthropic/claude-sonnet-4` 已不在 OpenRouter 的公开型号表里
 * (2026-12-08 读取,470 个型号);底层的 Claude Sonnet 4 由 Anthropic 于 2026-06-15 下线,官方指定的替代是 Sonnet 5.5。
 */
export const DEFAULT_OPENROUTER_MODEL = 'anthropic/claude-sonnet-5.5';

export const API_CONFIG = {
  openai: {
    apiKey: process.env.OPENAI_API_KEY || '',
    baseURL: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    // v6.8: 通用 LLM (高频: 规划/校验/质检) —— Claude Sonnet 4.6 via 主网关
    // v10.6.3 模型雷达:模型 ID 一律 getter 读 env —— 扫描采用后免重启生效
    get model() { return process.env.OPENAI_MODEL || 'claude-sonnet-4-6'; },
    // v12.61.0 P0-2:同网关备用模型(主模型 429/503 时先切同网关这些健康模型,再落慢 MiniMax)。
    // 逗号分隔,如 OPENAI_ALT_MODELS=claude-sonnet-5-5,claude-sonnet-4-6。缺省空。
    get altModels(): string[] { return (process.env.OPENAI_ALT_MODELS || '').split(',').map(s => s.trim()).filter(Boolean); },
    // v7.0: 编剧/导演 创意主 LLM —— 默认 DeepSeek 最强 deepseek-v4-pro (独立 endpoint, 推理模型/质量优先)
    get creativeModel() { return process.env.OPENAI_CREATIVE_MODEL || 'deepseek-v4-pro'; },
    // v7.1: 创意"快档" LLM —— deepseek-v4-flash, 同属 DeepSeek v4 最新一族, 推理 token 远少于 pro
    //   用于"快草稿对比 / 润色basic"这类需要秒级响应的轻量环节 (pro 单次 35-75s 体验太差)。
    //   pro 仍用于主管线 runWriter / 导演 / 润色pro 等质量优先环节。
    get creativeFastModel() { return process.env.OPENAI_CREATIVE_FAST_MODEL || 'deepseek-v4-flash'; },
    creativeBaseURL: process.env.CREATIVE_BASE_URL || process.env.DEEPSEEK_BASE_URL || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    creativeApiKey: process.env.CREATIVE_API_KEY || process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY || '',
    // v7.0: 全局 LLM 兜底 —— 任何主 LLM 异常/欠费 → 路由到 MiniMax (OpenAI 兼容)
    // v12.419:改成 getter —— 与同文件模型 ID 一致的理由(「扫描采用后免重启生效」)。
    // 此前这两项在**模块加载时就求值**:进程起来之后再设 LLM_FALLBACK_API_KEY
    // (管理界面改配置、或测试里注入)一律不生效,而表现是「配了但没用上」,
    // 没有任何报错。写这一版时就是被它绊住的 —— 自动挑选独立评分方读到的是空 key。
    get fallbackBaseURL() { return process.env.LLM_FALLBACK_BASE_URL || 'https://api.minimaxi.com/v1'; },
    get fallbackApiKey() { return process.env.LLM_FALLBACK_API_KEY || process.env.MINIMAX_API_KEY || ''; },
    // v12.94.0 OpenRouter 档(70+ provider 自动健康路由;配 key 即启用)
    openrouterApiKey: process.env.OPENROUTER_API_KEY || '',
    openrouterBaseURL: process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
    get openrouterModel() { return process.env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_MODEL; },
    get fallbackModel() { return process.env.LLM_FALLBACK_MODEL || DEFAULT_FALLBACK_MODEL; },
    pricing: {
      input: 2.5,  // $/1M tokens
      output: 10   // $/1M tokens
    }
  },

  minimax: {
    apiKey: process.env.MINIMAX_API_KEY || '',
    groupId: process.env.MINIMAX_GROUP_ID || '',
    get imageModel() { return process.env.MINIMAX_IMAGE_MODEL || ''; },
    // v12.333:归一化。minimax.service 的**每一个**调用点都自己拼 `/v1/...`,所以 base 必须不带
    // 版本段;而几乎所有网关文档给的地址都以 `/v1` 结尾,照抄进来就全线 `/v1/v1/...` 404,
    // 且没有任何一行报错说得清原因(我自己就被同一颗地雷误导过一次)。
    baseURL: normalizeBaseURL(process.env.MINIMAX_BASE_URL || 'https://api.minimaxi.com', { stripApiVersion: true }),
    pricing: 0.15  // ¥/秒
  },

  vidu: {
    apiKey: process.env.VIDU_API_KEY || '',
    // v12.461:Vidu 主机的**唯一**默认值,vidu.service 直接读这里。
    // 此前这里写的是 api.vidu.ai(打不到官方接口),v12.403 只在 service 里另写了一份正确的
    // api.vidu.com —— 两份默认值一对一错,错的那份恰好没人读,所以没人发现;谁先接上它,流量就打错主机。
    // getter:与 service 原先「构造时读 env」的时机一致(理由同上面 v12.419 那两项)。
    get baseURL() { return process.env.VIDU_BASE_URL || 'https://api.vidu.com'; },
    pricing: 0.3  // ¥/秒
  },

  keling: {
    apiKey: process.env.KELING_API_KEY || '',
    baseURL: process.env.KELING_BASE_URL || 'https://api.klingai.com',
    pricing: 0.2  // ¥/秒
  },

  // Veo / Sora 视频生成 —— 通过 qingyuntop 聚合网关
  // 文档: https://api.qingyuntop.top/about
  // 路径:
  //   unified 格式: POST /v1/video/create  → GET /v1/video/query?id=<id>
  //   openai  格式: POST /v1/videos        → GET /v1/videos/<id>
  veo: {
    apiKey: process.env.VEO_API_KEY || '',
    baseURL: process.env.VEO_BASE_URL || 'https://api.qingyuntop.top',
    // v6.8: 默认升到最强 Veo 3.1 Pro; unified 通道 (qingyuntop /v1/video/create)
    get model() { return process.env.VEO_MODEL || 'veo3.1-pro'; },
    format: process.env.VEO_API_FORMAT || 'unified', // 'unified' | 'openai'
    get fallbackModels() {
      return (process.env.VEO_FALLBACK_MODELS || 'veo3.1') /* sora-2 退役:API 2026-09-24 停服 */
        .split(',').map(s => s.trim()).filter(Boolean);
    },
    pricing: 0.25  // ¥/秒（估算）
  },

  // qingyuntop 聚合网关（统一 Key，可被所有视频/图像服务共享）
  qingyuntop: {
    apiKey: process.env.QINGYUNTOP_API_KEY || process.env.VEO_API_KEY || '',
    baseURL: process.env.QINGYUNTOP_BASE_URL || 'https://api.qingyuntop.top',
  },

  // ── 高级一致性引擎 ──

  fal: {
    apiKey: process.env.FAL_KEY || '',
    baseURL: 'https://queue.fal.run',
    pricing: 0.04  // $/image（FLUX Kontext）
  },

  comfyui: {
    url: process.env.COMFYUI_URL || 'http://localhost:8188',
    enabled: process.env.COMFYUI_ENABLED === 'true',
    pricing: 0  // 本地运行，无额外费用
  },

};
