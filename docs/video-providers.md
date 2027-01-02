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

## 自动发现自定义目录

安装目录模块之前，请阅读[插件兼容检查](plugin-compatibility.md)，同时核对配套声明、权限、单价、覆盖测试和同名冲突。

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

## 断网后核对视频提交回执

在项目的「技术监看」里打开「视频提交回执」。先按镜头号、引擎和登记时间查服务商任务列表，再核对账单。Seedance 方舟返回任务号时记录本机收到受理信息的时间和任务号的 SHA-256 摘要。其他插件若只返回成片链接，受理时间可能为空。受理和扣费是两件事。

- 整片生成在主插件链和旧引擎调度时先登记本地标识。遇到断网、超时或无法判断是否已送达时，该镜头暂停，队列重放和另开任务都不能替它重发。已经完成的其他镜头保留。明确拒绝建单仍可走备用引擎。
- 若上游仍在处理，请继续等候。项目所有者核对完任务和账单后，才能点「核对后解除暂停」。进程意外中止留下的「正在提交」或「已受理」记录，最后一次更新超过 30 分钟后才开放人工核对。此时上游仍可能在运行。
- 解除只允许另开任务。原任务不会重发，上游任务也不会取消。另开任务可能再次收费。刷新可查看最新状态，最多显示 200 条，待核对的镜头优先。
- 这个保护限定在整片视频调度入口。单镜重生、插件内部自行重试以及没有把网络错误传回调度器的第三方实现需分别核查。回执表不保存提示词、原始任务号或私有插件名称。

### 视频费用如何核对

「本页视频费用」只统计列表内的记录。各镜头以任务结果写回时保存的数值为准，换配置后不会按新单价重算。

- **上游回执**只接受插件返回的人民币结算金额。插件需要在 `VideoGenerateResult.billingReceipt` 中给出 `currency: 'CNY'`、`final: true`、数字 `amount` 和与 `upstreamId` 一致的 `taskId`。服务商明确结算为零时才显示零元。插件对所填金额负责，系统不联网验证账单。
- **价目估算**包括按方舟返回的用量乘价目算出的金额，以及插件给出的正数估价。用量凭证无法证明实际扣款。
- **费用未知**包括历史缺失、仅有预算预留、币种不符或任务号错配。只统计笔数。缺少金额的小计显示横线，避免把未知记作免费。

项目成本归因和预算提醒仍包含时长、单价等估算。对账时不要把预算和本页回执相加。

## 视频服务下线演练

在「API 健康」里打开「视频服务下线演练」。选择计划停用的引擎，查看本人项目中匹配的提交回执和历史用量笔数。两项可能是同一次生成。没有历史证据的项目不会列入清单。演示模式关闭这个入口。

1. 先配置替代引擎。下拉框只检查本机配置，没有试扣款，也没有验证实时余额、模型权限或成片质量。
2. 选择替代引擎，点「仅替换此项目」，在确认窗口核对项目名和替换方向。操作只保存路由规则。实际生成仍可能收费。
3. 刷新后查看项目旁的替换方向。需要撤回时选原先的停用引擎，点「回退替换」。一个项目同一时间只保存一条规则。另一个窗口更改后，请刷新并重新核对。

现支持 Seedance 方舟、MiniMax、Veo 和可灵。后续整片生成的插件链、旧引擎和失败重试，以及共用的单镜重生入口会移除停用引擎，在各自可用候选中优先选替代项。画幅、时长、首尾帧、主体参考、预算和现有兜底仍然生效。若替代项不符合条件，可能由其他候选出片。切换不会改写已开始的生成、历史用量、模型名称或已有媒体。直接调用厂商的专用接口、独立 4K 重渲和审片自动修复不受这条规则控制。

## 供应商同题验收

在「API 健康」展开「视频镜头候选引擎」，找到「供应商同题验收」。演示模式和旧链路不显示这个面板。页面不会提交生成任务。

1. 固定使用 5 秒、16:9，分别测试首帧、首帧与角色、首尾帧。逐题使用清单中的同一段提示词、同一套有权使用的素材和相同的输出规格。候选列表根据当前配置、时长和参考类型筛选。请另行核对画幅、余额和权限。没有实测时，下载的 JSON 只有测试题、评判条件和候选信息。
2. 点「核对我的回执」，按引擎、时间和镜号找出本人项目里对应的任务。查询最近 200 条带任务摘要、已完成或上游已受理后失败的记录，保留可识别的公开引擎，按引擎和任务摘要去重。系统不会自动比对素材和参数。请自行核对原始任务，选择测试题，审看镜头后按需勾选「已审看，镜头可用」，最后确认计入。失败样本只能记为不可用。
3. 计时从本地登记到任务结果写回，包含等待时间。可用率的分母只包括已手动确认的样本。对比前先核对每家样本数与题型分布，缺失的回执和未计入的失败会影响结论。结算回执、估价和未知费用分别统计，页面不评选优胜者。
4. 选错时点「移除」重新关联。刷新后本次选择会清空，原始回执不变。「下载去隐私清单」仅保存固定题目、规格、公开候选和按引擎汇总的结果，省略项目名、任务号、镜号、提交时间、素材地址与私有插件名。

## 视频已生成，项目里还没有原片

在项目监看台打开「视频提交回执」。主流程为带镜号的远程视频写入素材卡后，可以查看「视频转存阶段」。卡片分别显示生成结果、下载、持久化入库和费用证据，按镜号每页显示至多 200 条转存记录。用「下一页转存」查看后面的镜头。重取后仍停留在当页，项目切换后从第一页开始。上方的受理记录与费用汇总不会因转存翻页重复累加。已经取得地址时，原片仍可能没有下载成功。下载和入库期间每 15 秒更新心跳，点「刷新回执」查看最近一次更新。

- 取回或入库失败时，项目所有者可点「只重取原视频」。如果进程中断，最后一次更新超过 5 分钟后也可重取。操作使用服务器留存的原始地址，仅下载视频，不会拿封面替代，不创建新任务。原地址已过期时，请先去服务商核对原件，重新生成仍有可能收费。
- 重取期间若镜头已换版，旧文件不能覆盖新版。重新打开项目后可从原记录继续。相同结果已经入库时，主流程续跑优先保留原件。
- 同项目同一镜头只有唯一匹配的生成结果地址摘要时才引用对应费用。匹配不到或多次使用同一地址时显示未知。阶段表不增加费用小计。
- 此表针对主流程新增的远程视频，支持 MP4 和标明类型的 WebM。旧记录、本地直出、尚未返回地址和未写入素材卡的任务没有这份转存记录。判断视频容器只能排除明显的图片或无效响应，仍需在交付前检查播放和画质。
