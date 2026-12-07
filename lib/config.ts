// API 配置
import { normalizeBaseURL } from './base-url';

export const DEFAULT_FALLBACK_MODEL = 'MiniMax-M3.1-Flash';

export const API_CONFIG = {
  openai: {
    apiKey: process.env.OPENAI_API_KEY || '',
    baseURL: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    // v6.8: 通用 LLM (高频: 规划/校验/质检) —— Claude Sonnet 4.6 via 主网关
    // v10.6.3 模型雷达:模型 ID 一律 getter 读 env —— 扫描采用后免重启生效
    get model() { return process.env.OPENAI_MODEL || 'claude-sonnet-4-6'; },
    // v12.61.0 P0-2:同网关备用模型(主模型 429/503 时先切同网关这些健康模型,再落慢 MiniMax)。
    // 逗号分隔,如 OPENAI_ALT_MODELS=claude-sonnet-4-20250514,claude-sonnet-4-6。缺省空。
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
    get openrouterModel() { return process.env.OPENROUTER_MODEL || 'anthropic/claude-sonnet-4'; },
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
