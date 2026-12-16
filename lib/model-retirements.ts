/**
 * 厂商已经下线、或已公告下线日期的模型 ID —— 拿来和代码里写死的默认型号对照。
 *
 * ── 为什么要有它 ────────────────────────────────────────────────────
 * 2026-12 发现我们有好几个默认型号指向了厂商早已下线的模型,而且没有一次是自己发现的:
 *   · 兜底文本模型 `MiniMax-M2.7`(2026-11-18 下线)—— 一位社区贡献者提 PR 才知道;
 *   · 按需开启的 GPT Image 默认 `gpt-image-1`(2026-10-23 停服)、旧出图服务里兜底的 `dall-e-3`
 *     (2026-05-12 停服)—— 做竞品复核时顺带翻出来的;
 *   · 视觉质检兜底用的 `abab7-chat-preview`、经网关调的 Seedream 4.5(2026-11-24 关停)、
 *     OpenRouter 兜底档的 `anthropic/claude-sonnet-4` —— 把全部默认型号扫了一遍才看到。
 *
 * 这类问题不会自己暴露:一个 provider 报错,调用就落到下一家,没有任何东西变红。
 * 所以把「谁已经下线了」记成数据,由 `tests/default-models-not-retired.test.ts` 去扫代码:
 * 任何字符串字面量等于这里的某个 ID、而且它已经过了停服日,测试就红。
 *
 * ── 怎么维护 ────────────────────────────────────────────────────────
 * 每轮竞品复核(`docs/competitive/claims.json` 的观察清单里有「厂商下线公告」一组)把各家的下线页读一遍,
 * 新下线的、新公告停服日的,往这里加一条。**只记从厂商自己的页面上读到的**(或厂商接口原样返回的报错,
 * 这种在 note 里写明),`source` 写那个页面,`checkedOn` 写哪天读的。
 * 还没到停服日的写 `deprecated` —— 到了那一天测试会自己变红,那正是提醒。
 *
 * 经聚合网关调的型号(Seedream、OpenRouter 上的各家)记的是**上游厂商**的状态:
 * 上游关停后网关还供不供、换没换名字,要看网关自己 —— 清单管不到,note 里会写明。
 *
 * 这份清单只会让「已经知道下线的型号」不再被写回代码;**新的下线仍然要有人去读公告**。
 */
export interface ModelRetirement {
  /** 请求里写的型号 ID(比对时不分大小写) */
  id: string;
  vendor: string;
  /** retired = 已经调不通;deprecated = 还能调,厂商已公告停服日 */
  status: 'retired' | 'deprecated';
  /** 停服日 YYYY-MM-DD;厂商只说「已下线」没给日期的留空 */
  on: string;
  /** 厂商建议换成什么 */
  replacement?: string;
  /** 厂商自己的页面 */
  source: string;
  /** 哪天读的 */
  checkedOn: string;
  note?: string;
  /** 代码里仍允许出现这个 ID 的文件,以及为什么(比如专门识别并剔除它的防护代码) */
  allowedIn?: Array<{ file: string; why: string }>;
}

const OPENAI = 'https://developers.openai.com/api/docs/deprecations';
const MINIMAX = 'https://platform.minimax.io/docs/faq/models';
const ANTHROPIC = 'https://platform.claude.com/docs/en/about-claude/model-deprecations';
const GOOGLE = 'https://ai.google.dev/gemini-api/docs/deprecations';
const VOLCENGINE = 'https://www.volcengine.com/docs/82379/1350667';
const DEEPSEEK = 'https://api-docs.deepseek.com/updates/';

export const MODEL_RETIREMENTS: ModelRetirement[] = [
  // ── MiniMax 文本 ──
  ...['MiniMax-M2.7', 'MiniMax-M2.7-highspeed', 'MiniMax-M2.5', 'MiniMax-M2.5-highspeed'].map((id): ModelRetirement => ({
    id, vendor: 'MiniMax', status: 'retired', on: '2026-11-18', replacement: 'MiniMax-M3.1-Flash', source: MINIMAX, checkedOn: '2026-12-07',
    note: '按量计费的调用停服;套餐用户的旧名自 2026-10-19 起被路由到 M3.1 Flash',
  })),
  ...['MiniMax-M2.1', 'MiniMax-M2.1-highspeed', 'MiniMax-M2', 'M2-her'].map((id): ModelRetirement => ({
    id, vendor: 'MiniMax', status: 'retired', on: '', replacement: 'MiniMax-M3.1-Flash', source: MINIMAX, checkedOn: '2026-12-07',
  })),
  { id: 'abab7-chat-preview', vendor: 'MiniMax', status: 'retired', on: '', replacement: 'MiniMax-M3.1-Flash', source: MINIMAX, checkedOn: '2026-12-08',
    note: '官方现行型号表和已下线表里都没有 abab 系列;2026-12-08 真调返回 404「The model "abab7-chat-preview" is no longer available (2069)」' },
  // ── MiniMax 音乐:官方「已下线模型」表里有它们,同页又写「历史付费用户可继续使用现有 API」──
  ...['music-3.0', 'music-2.6', 'music-cover', 'music-3.0-free', 'music-2.6-free', 'music-cover-free', 'Music-2.5+', 'Music-2.5', 'Music-2.0'].map((id): ModelRetirement => ({
    id, vendor: 'MiniMax', status: 'retired', on: '2026-08-20', source: MINIMAX, checkedOn: '2026-12-08',
    note: '2026-08-20 起不对新用户开放;历史付费用户仍可调用',
    // 代码里只有 music-2.6 在用(三个文件),放行也只登记这三处
    allowedIn: id === 'music-2.6' ? [
      { file: 'services/minimax.service.ts', why: 'MiniMax 作曲的实现。它排在作曲回落链的最后一档(ElevenLabs → 自托管 → MiniMax),历史付费用户仍然调得通,报 410 / 2153 时如实说明' },
      { file: 'videos/wc-promo/gen-bgm.mjs', why: '宣传片配乐的手动生成脚本,用仓库 owner 自己的 MiniMax 账号跑;owner 是历史付费用户,仍然调得通。新用户照着跑会被拒' },
      { file: 'videos/wind-comic-promo/gen-bgm.mjs', why: '中文版宣传片配乐的手动生成脚本,情况同上' },
    ] : undefined,
  })),
  // ── 可灵视频 ──
  { id: 'kling-v1-6', vendor: 'Kling', status: 'retired', on: '', replacement: 'kling-v3', source: 'https://api-beijing.klingai.com/v1/videos/image2video', checkedOn: '2026-12-16',
    note: '接口原样返回 1203「The model kling-v1-6 has been discontinued and is no longer available」;它专属的 multi-image2video 接口同日返回 1203「This API is no longer available」' },
  // ── OpenAI 出图 ──
  { id: 'gpt-image-1', vendor: 'OpenAI', status: 'retired', on: '2026-10-23', replacement: 'gpt-image-2.5-sunburst / gpt-image-2.5-flare', source: OPENAI, checkedOn: '2026-12-07',
    note: '官方页给它写的替换型号是 2.5 系;我们的默认值直接换到了现行的 2.6 系(官方给 gpt-image-2 等后来几个型号写的替换型号)' },
  ...['gpt-image-1-mini', 'gpt-image-1.5', 'chatgpt-image-latest'].map((id): ModelRetirement => ({
    id, vendor: 'OpenAI', status: 'retired', on: '2026-12-01', replacement: 'gpt-image-2.6-flare / gpt-image-2.6-sunburst', source: OPENAI, checkedOn: '2026-12-07',
  })),
  ...['dall-e-3', 'dall-e-2'].map((id): ModelRetirement => ({
    id, vendor: 'OpenAI', status: 'retired', on: '2026-05-12', replacement: 'gpt-image-2.6-flare / gpt-image-2.6-sunburst', source: OPENAI, checkedOn: '2026-12-07',
  })),
  { id: 'gpt-image-2', vendor: 'OpenAI', status: 'deprecated', on: '2027-02-10', replacement: 'gpt-image-2.6-flare / gpt-image-2.6-sunburst', source: OPENAI, checkedOn: '2026-12-07' },
  // ── OpenAI 文本(.env.example 的示例值在用)──
  ...['gpt-4o-mini', 'gpt-4o-mini-2024-07-18', 'gpt-4o', 'gpt-4o-2024-08-06', 'gpt-4o-2024-11-20'].map((id): ModelRetirement => ({
    id, vendor: 'OpenAI', status: 'deprecated', on: '2027-01-14', replacement: 'gpt-6-luna', source: OPENAI, checkedOn: '2026-12-08',
    note: '页面按型号族列(GPT-4o / GPT-4o mini)并给出快照 ID;不带日期的别名指向这些快照',
  })),
  { id: 'gpt-4o-2024-05-13', vendor: 'OpenAI', status: 'retired', on: '2026-10-23', source: OPENAI, checkedOn: '2026-12-08' },
  { id: 'chatgpt-4o-latest', vendor: 'OpenAI', status: 'retired', on: '2026-02-17', source: OPENAI, checkedOn: '2026-12-08' },
  // ── OpenAI 语音 ──
  ...['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd'].map((id): ModelRetirement => ({
    id, vendor: 'OpenAI', status: 'deprecated', on: '2027-01-06', replacement: 'gpt-realtime-2.1-mini', source: OPENAI, checkedOn: '2026-12-08',
    note: '官方指定的替代走实时接口,不是 /v1/audio/speech。v13.25 起 OpenAI 兼容语音端点不再有默认型号',
  })),
  // ── OpenAI 视频 ──
  ...['sora-2', 'sora-2-pro'].map((id): ModelRetirement => ({
    id, vendor: 'OpenAI', status: 'retired', on: '2026-09-24', source: OPENAI, checkedOn: '2026-12-07',
    note: '官方:没有一对一的替代。services/veo.service.ts 里有退役防护,按前缀认出模型链里的 Sora 系并剔除',
  })),
  // ── Anthropic ──
  ...([
    ['claude-sonnet-4-5-20250929', '2026-11-30'], ['claude-sonnet-4-5', '2026-11-30'],
    ['claude-sonnet-4-20250514', '2026-06-15'], ['claude-opus-4-20250514', '2026-06-15'], ['claude-opus-4-1-20250805', '2026-08-05'],
    ['claude-3-7-sonnet-20250219', '2026-02-19'], ['claude-3-5-haiku-20241022', '2026-02-19'], ['claude-3-haiku-20240307', '2026-04-20'],
    ['claude-3-5-sonnet-20241022', '2025-10-28'], ['claude-3-5-sonnet-20240620', '2025-10-28'],
  ] as const).map(([id, on]): ModelRetirement => ({
    id, vendor: 'Anthropic', status: 'retired', on, replacement: id.includes('sonnet') ? 'claude-sonnet-5-5' : undefined, source: ANTHROPIC, checkedOn: '2026-12-08',
  })),
  { id: 'claude-opus-4-5-20251101', vendor: 'Anthropic', status: 'deprecated', on: '2027-01-22', source: ANTHROPIC, checkedOn: '2026-12-08' },
  { id: 'anthropic/claude-sonnet-4', vendor: 'Anthropic(经 OpenRouter)', status: 'retired', on: '2026-06-15', replacement: 'anthropic/claude-sonnet-5.5', source: ANTHROPIC, checkedOn: '2026-12-08',
    note: 'OpenRouter 的写法。底层型号 Anthropic 2026-06-15 下线;OpenRouter 公开型号表(https://openrouter.ai/api/v1/models,2026-12-08 读取)里已没有这个 ID' },
  // ── Google(Gemini API)──
  ...['gemini-2.5-flash-image', 'google/gemini-2.5-flash-image'].map((id): ModelRetirement => ({
    id, vendor: id.startsWith('google/') ? 'Google(经 OpenRouter)' : 'Google', status: 'deprecated', on: '2027-03-15', replacement: 'gemini-3.1-flash-lite-image', source: GOOGLE, checkedOn: '2026-12-08',
    note: id.startsWith('google/') ? 'OpenRouter 的写法(按需开启的 OpenRouter 出图 provider 的默认值);2026-12-08 仍在 OpenRouter 型号表里' : undefined,
  })),
  ...([
    ['gemini-3.1-flash-image-preview', '2026-06-25'], ['gemini-3-pro-image-preview', '2026-06-25'],
    ['gemini-2.5-flash-image-preview', '2026-01-15'], ['gemini-2.0-flash-preview-image-generation', '2025-11-14'],
    ['veo-3.1-generate-preview', '2026-10-22'], ['veo-3.1-fast-generate-preview', '2026-10-22'], ['veo-3.1-lite-generate-preview', '2026-10-22'],
    ['veo-3.0-generate-001', '2026-06-30'], ['veo-3.0-fast-generate-001', '2026-06-30'], ['veo-2.0-generate-001', '2026-06-30'],
    ['veo-3.0-generate-preview', '2025-11-12'], ['veo-3.0-fast-generate-preview', '2025-11-12'],
  ] as const).map(([id, on]): ModelRetirement => ({ id, vendor: 'Google', status: 'retired', on, source: GOOGLE, checkedOn: '2026-12-08' })),
  // ── 火山方舟(Seedream / Seedance;我们经聚合网关调)──
  { id: 'doubao-seedream-4-5-251128', vendor: '火山方舟', status: 'retired', on: '2026-11-24', replacement: 'doubao-seedream-5-0-pro-260628', source: VOLCENGINE, checkedOn: '2026-12-08',
    note: '第十批下线:直接关停,出图/出视频型号不自动迁移' },
  ...['doubao-seedream-5-0-lite-260128', 'doubao-seedream-5-0-260128'].map((id): ModelRetirement => ({
    id, vendor: '火山方舟', status: 'retired', on: '2026-11-24', replacement: 'doubao-seedream-5-0-pro-260628', source: VOLCENGINE, checkedOn: '2026-12-08',
  })),
  { id: 'doubao-seedream-4-0-250828', vendor: '火山方舟', status: 'retired', on: '2026-11-24', replacement: 'doubao-seedream-4-0-20260415', source: VOLCENGINE, checkedOn: '2026-12-08' },
  { id: 'doubao-seedream-3-0-t2i-250415', vendor: '火山方舟', status: 'retired', on: '2026-05-11', replacement: 'doubao-seedream-5-0-pro-260628', source: VOLCENGINE, checkedOn: '2026-12-08',
    note: '第八批;当时指定的替换型号 5-0-lite-260128 后来也下线了' },
  { id: 'doubao-seededit-3-0-i2i-250628', vendor: '火山方舟', status: 'retired', on: '2026-03-31', replacement: 'doubao-seedream-5-0-pro-260628', source: VOLCENGINE, checkedOn: '2026-12-08',
    note: '第六批;当时指定的替换型号 seedream-4-5 后来也下线了' },
  ...['doubao-seedance-1-0-pro-250528', 'doubao-seedance-1-0-pro-fast-251015'].map((id): ModelRetirement => ({
    id, vendor: '火山方舟', status: 'retired', on: '2026-11-24', replacement: 'doubao-seedance-2-0-mini-260615', source: VOLCENGINE, checkedOn: '2026-12-08',
  })),
  { id: 'doubao-seedance-1-5-pro-251215', vendor: '火山方舟', status: 'retired', on: '2026-09-21', replacement: 'doubao-seedance-2-0-mini-260615', source: VOLCENGINE, checkedOn: '2026-12-08' },
  ...['doubao-seedance-1-0-lite-t2v-250428', 'doubao-seedance-1-0-lite-i2v-250428'].map((id): ModelRetirement => ({
    id, vendor: '火山方舟', status: 'retired', on: '2026-05-11', replacement: 'doubao-seedance-2-0-fast-260128', source: VOLCENGINE, checkedOn: '2026-12-08',
  })),
  // ── DeepSeek ──
  ...['deepseek-chat', 'deepseek-reasoner'].map((id): ModelRetirement => ({
    id, vendor: 'DeepSeek', status: 'deprecated', on: '2026-07-24', replacement: 'deepseek-flash / deepseek-v4-pro', source: DEEPSEEK, checkedOn: '2026-12-08',
    note: '更新日志(V4 发布那条)预告这两个旧名 2026-07-24 停用;现行价格页只列 deepseek-flash 和 deepseek-v4-pro',
  })),
];

const BY_ID = new Map(MODEL_RETIREMENTS.map((m) => [m.id.toLowerCase(), m]));

/** 这个型号 ID 在不在清单上(不分大小写);不在返回 undefined */
export function retirementOf(modelId: string): ModelRetirement | undefined {
  return BY_ID.get(String(modelId ?? '').trim().toLowerCase());
}

/**
 * 到 today(YYYY-MM-DD)这一天,它是不是已经调不通了。
 * retired 一律算;deprecated 要过了停服日才算(停服日当天就算)。
 */
export function isShutDown(m: ModelRetirement, today: string): boolean {
  if (m.status === 'retired') return true;
  return !!m.on && m.on <= today;
}
