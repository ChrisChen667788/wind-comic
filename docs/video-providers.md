# 视频引擎与镜头参考

## 开机前核对

在工作室的[健康页](../app/dashboard/health/page.tsx)展开「视频镜头候选引擎」，查看当前配置下的候选顺序。列表按 3 秒、5 秒、8 秒分组，默认 5 秒。选择与本镜匹配的一列，检查「首帧」「角色和首帧」「首尾帧」「角色和首尾帧」四种输入。查看此面板只读取配置，不调用生成，也不代表已验证供应商余额、配额或成片质量。

1. 在专业创作页选择时长，添加有图片的角色或角色参考，观察候选顺序。使用本机存储时，先确认引擎接收内嵌图。只支持首帧的插件可能不会出现在带角色图的列表中。
2. 点击开机时，页面重新获取配置。候选变化、刚从演示模式切换到真实模式、首屏未能预览、当前组合没有候选时，会提示用户核对风险。取消后不会提交本次开机请求。配置读取失败时，请稍后重试。若选择继续使用兜底，可能付费且部分参考不会生效。
3. 服务器在预算检查和生成前复核专业页送来的候选记录。顺序、时长、参考条件或存储方式发生变化时，可能返回 `409 video_profile_changed`。重新核对后再提交。旧客户端若没有传送这份记录，仍按原有流程逐镜调度。
4. 候选基于此刻的可用性和输入要求。剧本拆分后每镜的时长与参考可以不同。验收时请查看单镜实际使用的引擎、参考缺失提示与用量记录。

演示模式显示演示状态。传统引擎模式只显示当前模式。注册表模式使用 [selectProviders](../lib/video-providers/registry.ts) 筛选候选。同一公开名称可对应多个内部插件，面板隐藏私有名称，服务端可识别列表中的插件换序。版本标记反映插件标识及顺序，无法识别同一个插件内部换模型或改价格。

## 接入视频插件

在服务端调用 `registerVideoProvider` 注册实现。参考[内置适配器](../lib/video-providers/builtins.ts)与[类型定义](../lib/video-providers/types.ts)。优先级数字越小越靠前。请如实声明时长上限、输入形式和参考能力。`available()` 只检查本地条件，避免在打开页面时发起外部请求。将密钥保存在部署环境中，插件标识、日志、错误和示例均不应包含凭据。

## API contract

### `VideoProvider`

```ts
interface VideoProvider {
  id: string;                      // kebab-case 唯一标识
  name: string;                    // 显示名
  priority: number;                // 数字小先选 (Veo=60 / Kling=70 / Minimax=80 / Vidu=90)

  // ─── Capability flags ────────────────────────────────────
  supportsImage2Video: boolean;    // firstFrameUrl 非空时必需
  supportsText2Video: boolean;     // firstFrameUrl 空时必需
  supportsLastFrame: boolean;      // Kling FLF 同款首尾帧
  supportsSubjectReference: boolean; // Minimax S2V 多主体一致性
  maxDurationSec: number;          // request 超过会被 filter
  acceptsInlineImages?: boolean;   // 首帧 / 角色图收不收内嵌图(data:image/…;base64,…),见下节

  available: () => boolean;        // 同步检查, 不要做 I/O
  generate: (input: VideoGenerateInput) => Promise<VideoGenerateResult>;
}
```

### `VideoGenerateInput`

```ts
interface VideoGenerateInput {
  prompt: string;                              // 必填
  firstFrameUrl?: string;                      // 有值 = I2V
  lastFrameUrl?: string;                       // Kling FLF
  durationSec?: number;
  resolution?: string;                         // "1280x720"
  aspectRatio?: '16:9' | '9:16' | '1:1';
  mode?: 'standard' | 'professional';          // Kling
  style?: string;                              // Vidu
  subjectReferences?: { imageUrl: string; name?: string }[];   // Minimax S2V
  referenceImages?: string[];                  // 通用参考图
  label?: string;
  onProgress?: (pct: number, msg?: string) => void;
}
```

### `VideoGenerateResult`

```ts
interface VideoGenerateResult {
  videoUrl: string;     // 必须 http(s):// 或 data:video/*
  provider: string;
  durationSec?: number;
  upstreamId?: string;
  estCostCny?: number;
  framesIgnored?: boolean; // registry 标注:这一条是不带首帧 / 角色图、按文字出的
}
```

### 首帧和角色图是内嵌图时(`acceptsInlineImages`)

自部署默认把素材存在本机,分镜图和角色图的地址是 `/api/serve-file?key=…`,外面的服务打不开。
交给引擎链之前,它们会被读出来转成内嵌图:`firstFrameUrl`、`subjectReferences[].imageUrl` 可能是
`data:image/png;base64,…`(带前缀的 Data URL;要纯 base64 的接口自己去掉 `data:…;base64,` 前缀)。
配了 S3 等对象存储时则是公网地址。

- 声明 `acceptsInlineImages: true` 的 provider:照常收到首帧和角色图。
- 没声明的:首帧 / 角色图是内嵌图时,它**不会被选来带图出片**;带图的都没出成,才会让它不带图按文字出一次,
  结果标 `framesIgnored`,页面上会告诉用户这一镜没带上分镜图。(v13.30 前首帧一存在本机,整条链都按文字出片。)
- 附带的内嵌参考图(`referenceImages`、角度图)交给没声明的 provider 前会被去掉。
- 内置引擎里声明了的:MiniMax、可灵、Vidu 官方接口、万相 Wan 3.0、LTX(fal)、Grok Imagine(都对过官方文档);
  方舟 Seedance（`seedance-ark`）也已声明。自托管端点看 `SELFHOST_VIDEO_INLINE_IMAGES`。旧版即梦视觉服务（`seedance`）及经青云网关的 Vidu 未声明。
- 收内嵌图时,只发官方收的图片格式;格式对不上就**抛错**让注册表换下一家,别悄悄丢掉首帧按文字出片
  (内置引擎用的是 `lib/engine-frame` 的 `engineFrame(url, 引擎名, 格式白名单)`)。

返回的 `videoUrl` 必须以 `http` 或 `data:video` 开头. 任何其他形态都会被 registry 判失败, 跳到下一 provider.

---

## 调度规则 (selectProviders)

```
1. 过滤 available() === true，并跳过处于熔断冷却期的引擎
2. 过滤 capability:
   - hasFirstFrame   → supportsImage2Video
   - !hasFirstFrame  → supportsText2Video
   - hasLastFrame    → supportsLastFrame
   - hasSubjectRef   → supportsSubjectReference
   - 首帧 / 尾帧 / 角色图是内嵌图 → acceptsInlineImages
3. 过滤 maxDurationSec >= request.durationSec
4. 过滤 exclude 集合
5. 按 priority 升序
6. prefer 命中则顶到链头
```

`dispatchVideoGenerate(input)` 顺序执行选出来的链, 第一个 result.videoUrl 合法的就返回. 全部失败 → `result: null` + 完整 `tried` 数组便于审计.

---

## 方舟 Seedance 与其他引擎

未显式设置 `PLUGIN_CHAIN_MODE` 且配置了方舟 Seedance 时，视频生成默认优先尝试注册表。显式设置 `off`、`shadow` 或 `primary` 时，以该设置为准。方舟插件的优先级为 45，MiniMax 为 80。两者均能处理某个镜头时，方舟排在 MiniMax 前。自托管服务和自定义插件可能排得更靠前。首尾帧、内嵌图、时长限制以及引擎冷却状态都会影响候选，当前排列请在健康页查看。注册表失败后仍可能走传统引擎兜底。

**角色图里有真人脸**:方舟官方不收含真人人脸的参考图(错误码 `InputImageSensitiveContentDetected.PrivacyInformation`)。
被拒时这一镜去掉角色图、只用分镜图作首帧再出一次,页面上会说明;想带上角色图,换成插画 / 非写实风格。
官方只信任**同一个方舟账号** 30 天内的三类原始产物:Seedance 2.x 生成的含人脸视频、这类视频的尾帧图片、
Seedream 5.5 / 5.0 文生图的含人脸图片(压缩或转发后可能失效;走网关时账号是网关的,通常用不上)。

**有的网关参考图只收公网地址**:实测一个按方舟格式转发的网关,参考图模式发本机图片(内嵌图)回
「base64 image is not supported」,首帧模式照收。这时同样去掉角色图、只用分镜图作首帧出片并说明;
素材放到对象存储(配 S3 等,图片有公网地址)后角色图就能带上。

---

## 引擎链(`VIDEO_ENGINE_ORDER`)里的网关引擎

上面的插件注册表之外,主管线与单镜重生还有一条按 `lib/engine-order.ts` 排序的引擎链
(默认 `veo → minimax → kling`)。新引擎**不进默认链序**:只有在 `VIDEO_ENGINE_ORDER`
显式列出或用户显式选择时才参与,配了 key 也不会改变既有用户的出片结果。

### ModelHub(modelhub.cc)

一把 key 调 Seedance 2.0 / 2.5。实现:`services/modelhub.service.ts`(建任务 → 轮询 → 返回 URL)。

```bash
# .env.local
MODELHUB_API_KEY=...
MODELHUB_MODEL=seedance-2.0          # 可选,模型 id 见 GET https://modelhub.cc/v1/models(公开)
VIDEO_ENGINE_ORDER=modelhub,kling,veo
```

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `MODELHUB_API_KEY` | — | 必填,`Authorization: Bearer <key>` |
| `MODELHUB_BASE_URL` | `https://modelhub.cc` | 末尾 `/v1` 自动剪掉;控制台写的 `https://api.modelhub.cc/v1` 同样可用 |
| `MODELHUB_MODEL` | `seedance-2.0` | 时长按模型夹取:Seedance 2.0 系 4–15s,2.5 系 4–30s |
| `MODELHUB_RESOLUTION` | `720p`(推荐) | `480p` / `720p` / `1080p` / `2k` / `4k`(以所选模型支持为准)。1080p 及以上需调大 `ASSET_MAX_REMOTE_BYTES`,见下 |
| `MODELHUB_GENERATE_AUDIO` | 关 | `1` 让上游同时生成音频(实测设 false 也会带音轨,composer 对非原生音频镜照常丢弃) |
| `MODELHUB_DISABLE` | — | `1` 停用 |

- 首帧 + 尾帧(单镜重生显式尾帧)→ `functionMode: first_last_frames` + `image_file_1`(首)/ `image_file_2`(尾)。
  上游要求首尾帧模式**正好 2 张图**,且此模式下输出尺寸跟随输入图而非 `ratio`。
- 其余情况走**全能参考** `functionMode: omni_reference`:首帧(若有)作 `image_file_1`(人物/场景保持,但不是逐像素首帧,画幅按 `ratio`),
  后面接本镜的角色 / 场景 / 风格参考图(去重);分镜参考视频(与 MiniMax H3 同一份,`refVideoOptsForShot`)作 `video_file_1`。
  有参考视频时不走首尾帧。参考视频用没用上,经 `onRefOutcome` 报到进度流。
- 全能参考素材上限按模型:Seedance 2.0 系(含 fast / mini)图 9 / 视频 3 / 音频 3;2.5 图 30 / 视频 10 / 音频 10;
  2.5 Flash 图 10 / 视频 5 / 音频 5。参考图按上限截断。**参考视频的时长会并入计费**。
  公网 https 图发 JSON;站内图(经 `toEngineImage` 转成 data:)上游**拒收 data: URI 字段**(400),
  所以这种情况整个请求改发 `multipart/form-data`,图片 / 视频作文件分片。
- 画幅:`21:9 / 16:9 / 4:3 / 1:1 / 3:4 / 9:16`;上游不传 ratio 默认 9:16,所以其他比例不登记该引擎。
- 上游视频链接会过期(host 不固定:有时是 `media.modelhub.cc/api/proxy/video?...`,有时直接是上游 CDN) —— 返回值与其他引擎一样走既有本地持久化
  (`persistAsset`),不把外链当持久地址。媒体 CDN 需要浏览器式 User-Agent,`persistAsset` 出站下载现在统一带
  `PERSIST_USER_AGENT`(不按域名区分,因为结果链接的 host 不固定)。
- **文件大小 / 耗时(实测,seedance-2.0-mini)**:480p 4s ≈ 0.9–1.1MB,生成约 3 分钟;**1080p 15s(1920×1088)≈ 95MiB,
  生成约 20 分钟**。后者超过 `persistAsset` 默认 64MB 单文件上限(`ASSET_MAX_REMOTE_BYTES`),超限时不落盘、只剩会过期的外链。
  默认 720p;用 1080p 及以上请设 `ASSET_MAX_REMOTE_BYTES=268435456`(服务启动时若未调大会告警)。轮询默认上限 30 分钟。
- 建任务返回 5xx / 超时视为**结果未知**(上游可能已建任务),不自动重提,直接交给下一个引擎。
  失败 / 审核拦截的任务上游不计费。

---

## 自动发现自定义目录

将 `VIDEO_PROVIDERS_DIR` 指向仅管理员可写的可信服务端插件目录。目录内的 `.ts`、`.mjs`、`.js`、`.cjs` 模块需要在加载时调用 `registerVideoProvider(...)`，并与运行环境共用注册表。除编排器启动外，视频优先使用注册表时，首次读取健康信息也会触发发现。不要在模块加载时启动任务或扣费。演示模式的候选检查跳过目录发现。部署插件后重启服务，核对加载结果和不同输入的候选列表。

## 故障排查

| 现象                                                  | 可能原因                                          |
|------------------------------------------------------|---------------------------------------------------|
| 你的 provider 一直没被选                              | `available()` 同步返回 false / capability flag 不匹配请求 |
| `tried` 里看到 "invalid videoUrl"                     | `generate()` 返回的 url 不是 http/data: 开头      |
| `tried` 全是 timeout                                  | 上游 poll 太慢, 把 `TIMEOUT_MS` 调大              |
| FLF 总命中 kling 但失败                               | 按实际适配器检查首尾帧组合、图片格式、时长和上游错误。不要把私有原图直接改为公开链接。 |

---

## 测试

```bash
npx vitest run tests/v3-2-video-provider-registry.test.ts tests/video-priority-readiness.test.ts tests/shot-video-capabilities.test.tsx tests/shot-video-discovery.test.ts tests/video-preflight.test.ts
```

这些测试使用本地样例和替身，覆盖筛选、首次加载、同名插件换序、专业模式确认和服务端复核。接入实际供应商时需另行确认计费与输入限制。
