# 接你自己的 image / video provider · Bring Your Own Image Provider

> v3.2 P1 (本仓库 main 分支已落地). 加一个新 image API = 写 1 个文件 + 1 个 env 变量, **不改 orchestrator**.
>
> *v3.2 P1: Add a new image API = 1 file + 1 env var. No orchestrator changes.*

跟 [`llm-providers.md`](llm-providers.md) 的关系: LLM 切换走 OpenAI-compat endpoint, 改 env 即可; image/video 不一样, 每家 API 形态都不同 (MJ 的 `--cref/--sref`, Minimax 的 `subject_reference[]`, Vidu 的 multi-frame, Kling 的 `image_tail`, Replicate 的 `version+input.prompt`, Replicate 的 webhook 异步, ComfyUI 的 workflow JSON ...). 所以需要一个轻量 plugin 接口.

---

## 1 分钟接入新 provider

```ts
// services/image-providers/my-replicate.ts  (任意路径都行, 只要被 import)
import { registerImageProvider } from '@/lib/image-providers/registry';

if (process.env.MY_REPLICATE_KEY) {
  registerImageProvider({
    id: 'my-replicate',
    name: 'My Replicate Endpoint',
    supportsRefs: true,
    maxRefImages: 4,
    priority: 50,                   // 数字小 = 高优先级. 内置 minimax-multi=90 / kontext=110 / mj=115 / minimax-single=120
    available: () => !!process.env.MY_REPLICATE_KEY,
    async generate({ prompt, aspectRatio, referenceImages, cref, sref }) {
      const r = await fetch('https://api.replicate.com/v1/predictions', {
        method: 'POST',
        headers: {
          Authorization: `Token ${process.env.MY_REPLICATE_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          version: 'YOUR_MODEL_HASH',
          input: {
            prompt,
            width: aspectRatio === '9:16' ? 768 : 1024,
            height: aspectRatio === '9:16' ? 1024 : 768,
            // Replicate 支持 image_ref 字段时合并
            // cref(角色图)排最前:同一张常常也在 referenceImages 里,先去重再截断
            reference_images: [...new Set([cref, sref, ...(referenceImages || [])].filter(Boolean))].slice(0, 4),
          },
        }),
      });
      if (!r.ok) throw new Error(`replicate ${r.status}`);
      const data = await r.json();
      // (省略 poll — 见 lib/image-providers/example-replicate.ts)
      return { imageUrl: data.output[0], provider: 'my-replicate' };
    },
  });
}
```

然后在任意被 server 端 import 的位置加一行 `import 'services/image-providers/my-replicate'` (推荐 `app/api/create-stream/route.ts` 顶上). 注册副作用就把它加进 chain 了.

设环境变量:
```
MY_REPLICATE_KEY=r8_xxxxxxxxxxxx
```

重启 dev → 注册表自动接入 → orchestrator 调度 image 时把它放进 fallback chain.

---

## API contract (`lib/image-providers/types.ts`)

每个 provider 必须实现:

```ts
interface ImageProvider {
  id: string;                       // 唯一短 id (用于 prefer / exclude / 日志)
  name: string;                     // 人类可读
  supportsRefs: boolean;            // 能不能吃 reference images
  maxRefImages: number;             // 上限 (chain 选时排他超限的)
  acceptsInlineRefs?: boolean;      // 参考图收不收 data:image/…;base64(默认 false,见下)
  priority: number;                 // 0..999, 越小越优先. 内置 50-120 区间
  available: () => boolean;         // 立即调一次决定要不要进 chain
  generate: (input) => Promise<ImageGenerateResult>;
}

interface ImageGenerateInput {
  prompt: string;
  aspectRatio?: '16:9' | '9:16' | '1:1' | '2.35:1' | '4:3' | '3:4';
  referenceImages?: string[];       // http(s) URL;声明了 acceptsInlineRefs 的还会收到 data:image/…;base64
  cref?: string;                    // 主角脸参考 (MJ 语义), provider 不区分时合到 referenceImages
  sref?: string;                    // 风格参考 (MJ 语义), 同上
  cw?: number;                      // Cameo weight 0-125 (MJ); 非 MJ 可忽略
  label?: string;                   // 日志用
}

interface ImageGenerateResult {
  imageUrl: string;                 // 必须 http(s) 或 data:; 别返空字符串 / mock svg
  provider: string;                 // 实际 provider id (审计)
  upstreamId?: string;              // task/request id (可选)
  estCostCny?: number;              // 估算成本 ¥ (cost_log 用, 可选)
}
```

返 `Promise.reject(new Error(...))` 表示该 provider 失败, dispatch 会自动 fallback 到 chain 里下一个.

---

## 调度规则

`selectProviders(input)` 给一个调用场景排出 chain. 顺序:

1. `available()` 返 false 的全踢
2. `refCount > maxRefImages` 的全踢 (你 4 张 ref, MJ maxRef=2 → 跳过 MJ)
3. 参考图里有内嵌图、而它没声明 `acceptsInlineRefs` 的全踢
4. `exclude` set 里的踢 (调用方刚某 provider 崩了时用)
5. 剩下按 `priority` 升序
6. 如果指定了 `prefer`, 命中那个提到第一位

`dispatchImageGenerate(input, selection)` 用上面 chain 顺序 try; 第 1 个返合法 imageUrl 的赢. 全炸返 `{ result: null, tried: [...errors] }`.

### 角色参考图存在本机时

自部署默认把上传的图存在本机,地址是 `/api/serve-file?key=…`,外面的引擎打不开。出图前会统一读出来转成 `data:image/…;base64`(超过 1.5 MB 的先缩到长边 1536),再按引擎的能力分:

| 引擎 | 收得到吗 |
|---|---|
| fal FLUX Kontext(`FAL_KEY`)、MiniMax image-01、Seedream | 收得到 |
| Gemini(`GEMINI_API_KEY`) | 收得到(注册时声明了 `acceptsInlineRefs`) |
| Midjourney | 只收公网地址 —— 收不到,页面上会提示;配 S3 存储(`S3_PUBLIC_BASE_URL` 要公网可访问)后可用 |
| 网关上的 `flux.1-kontext-pro` | 这个接口只收文字 —— 收不到,会提示。网关确实支持传图时设 `KONTEXT_GATEWAY_IMAGE_INPUT=1`,只对公网图有效 |
| 自己接的 provider | 默认当作只收公网地址;请求体能放 base64 就声明 `acceptsInlineRefs: true` |

带着角色图(`cref`)时,链上没有谁收得下、或收得下的都失败了,会回到内置链,不会悄悄丢掉角色图。内置链也画不出来时,最后才不带参考图再问一次自定义 provider,并在页面上说明「只按文字画了」。只有场景 / 风格参考图时,仍允许最后降级成不带参考图(结果会标 `refsIgnored`)。

---

## 内置 providers (`lib/image-providers/builtins.ts`)

| id | name | refs | priority | env requirement |
|---|---|---|---|---|
| `minimax-multi` | Minimax image-01 (subject reference) | yes (1) | 90 | `MINIMAX_API_KEY` |
| `kontext` | `IMAGE_MODEL`(默认 `flux.1-kontext-pro`)via OpenAI 兼容网关 | yes (8) | 110 | `QINGYUNTOP_API_KEY` / `VEO_API_KEY` / `OPENAI_API_KEY` 任一(按这个顺序取 key 和对应网关) |
| `mj` | Midjourney via gateway | yes (2) | 115 | `MJ_API_KEY` |
| `minimax-single` | Minimax image-01 (text-to-image) | no | 120 | `MINIMAX_API_KEY` |

按需开启的 provider(各自一个文件,由 `builtins.ts` 引入;没配就不参与):

| id | name | refs | priority | 怎样开启 |
|---|---|---|---|---|
| `gemini-image` | Nano Banana (Gemini Image) | yes (3) | 55 | `GEMINI_API_KEY`(`GEMINI_IMAGE_ENABLED=0` 可关) |
| `openai-gpt-image` | GPT Image | no | 60 | `OPENAI_IMAGE_ENABLED=1` + key |
| `minimax-h3` | MiniMax H3 text to image | no | 61 | `MINIMAX_IMAGE_MODEL=MiniMax-H3-Image`(或 `-Highspeed`)+ `MINIMAX_API_KEY`,且 `MINIMAX_BASE_URL` 是官方地址(`api.minimax.cn` / `api.minimax.io`;默认的 `api.minimaxi.com` 会自动换成 `.cn`,填网关地址则不启用);按量计费,见 `.env.example` 的说明 |
| `minimax-h3-edit` | MiniMax H3 image edit | 1–8 | 62 | 与 H3 文生图共用型号与地域，另需 `MINIMAX_H3_IMAGE_EDIT=1` |

这三个不在内置名单里:某个请求只要有其中一个接得下(按参考图张数算),出图这一路就会先走 plugin 链(不必设 `PLUGIN_CHAIN_MODE`;显式设成 `off` 则不走),全失败再回内置链。

想让你的 provider 抢首位 — 设 priority < 90.

**谁走这张表**:整片生成时出图走编排器(默认先走内置链;请求里有上面按需开启的引擎接得下时先走 plugin 链)。
季封面、项目封面、角色三视图、试拍和视频引擎对比的首帧直接走注册表 —— 配了哪家用哪家,不再写死某一家
(项目封面原来写死 MiniMax、试拍 / 引擎对比原来写死 Midjourney,没配就 422)。

**返回内嵌图的引擎**(GPT Image、Gemini 返回 base64):编排器出图的出口和上面几个入口都会先落盘、换成站内地址
(配了 S3 则是公网地址)再往下传。

**注册表之外还有一档**:编排器内置链在掉进占位图之前,最后会试 OpenRouter 图像(`OPENROUTER_API_KEY`,
`lib/image-providers/openrouter-image.ts`,只收文字、不收参考图)。它不在注册表里,上面两张表不列。

想让 v3.2 plugin 全替代内置 — 不要 import `lib/image-providers/builtins.ts`, 或在 chain start 之前 `clearImageProviders()`.

---

## Auto-discover 目录 (可选)

如果你想"放进某文件夹就自动注册":

```ts
import { autoDiscoverProviders } from '@/lib/image-providers/registry';

// 例如 server 启动入口:
await autoDiscoverProviders('./custom-providers/');
```

`./custom-providers/` 下任何 `.mjs` / `.js` / `.cjs` 都会被 dynamic import — 触发其中的 `registerImageProvider()` 副作用.

注意:
- 仅 server 端有效 (typeof window !== 'undefined' 时 no-op)
- 没做沙箱, 加载的代码 = 完整 Node 权限. 别从不可信来源拉

---

## 故障排查

### ❌ Plugin 没生效 / 列表里找不到
- 确认 import 真发生了 (orchestrator 启动日志有 `[ImageProviders] registered <id>`)
- `available()` 返了 false? 检查 env key 是否真的设了
- maxRefImages 是不是被实际请求的 refCount 超过 → 那次调用就不会选你这个

### ❌ 注册了但内置仍然抢
- 你的 priority 数字 > 内置. 设 50 比 mj 的 100 优先
- 或者 input.prefer 不是你, 但内置数字本身就小

### ❌ generate() 一直返同一张图
- 你内部缓存了响应没改 — 注意每次 generate 都应当生成新的

### ❌ "all engines failed" 但日志看 chain 里其实没你
- 内置 image-router (`lib/image-router.ts`) 仍在 orchestrator 主路径里跑, 你的 plugin 是它之后的 fallback
- v3.2 P2 计划把主路径也搬到 plugin chain, 那时你的 priority 数字才会真打过内置. 当前仅作 4 个内置都炸时的 last-resort

---

## v3.2 之后 (P2)

- 把 `services/hybrid-orchestrator.ts:generateImage` 主路径也搬到 plugin chain (现在内置走老 image-router, plugin 是 fallback)
- video provider 同款接口 (`lib/video-providers/types.ts` + `registry.ts`) — Minimax/Veo/Kling/Vidu 同样适配
- TTS provider plugin — 跟 LLM 一样的 BYO 力度

PR 欢迎.

## 多图编辑

在「重生分镜」的生成前核对中，先看已读取的图片数量和可用的编辑方式。按手动上传、画风、角色的顺序描述图 1、图 2。同一张图片只保留首次出现的位置。草图锁另计。外链会在请求时尝试读取。

- [MiniMax 图片编辑](https://platform.minimax.cn/docs/api-reference/image-generation-h3-edits) 支持 1 至 16 张。Wind Comic 当前每次最多传 8 张，使用 `images[].image_url`，可混合公网地址和内嵌图片。请求体最多 64 MiB。开关默认关闭，开启前确认素材可外发和账号额度。请求超时后请先查上游账单。
- 本项目的 [Gemini 图片适配器](https://ai.google.dev/gemini-api/docs/image-understanding) 最多传 3 张，依次转为内嵌图片。此适配器限制单图原始内容 12 MiB、编码后完整请求 20 MiB。任一图片转换失败时，该适配器会在调用生成接口前停止。可重新上传 PNG、JPEG 或 WebP 后再试。
- 旧版 [image-01](https://platform.minimax.cn/docs/api-reference/image-generation-i2i) 适配器仍只发送一张主体图。没有合适的多图插件时，请先查看内置引擎的回退提示，或只保留最重要的一张角色图。

核对结果表示当前应用配置和输入格式匹配。实际接收与费用以服务商回执为准。

## 在分镜重生时选择文字用途

先写镜头描述，再选择「文字用途」。确切文字单独填写。原有镜头描述中若有禁止出现文字的要求，请先移除冲突的描述。

- **画面内文字**适合木牌、气泡和字卡。生成前核对只读取参考图和可用能力。带图时需有能保留全部参考图的 Seedream 通道。没有参考图时还可选择已配置的千问图像。确认后仅请求显示的引擎一次，失败即停止。预算检查按单张图片估算，账单以上游记录为准。出图后在分镜校对中逐字核对，模型可能写错字。
- **字幕**在本机导出本镜的纯文本。导出的文件没有时间码，请按实际对白对时。
- **品牌字标**在浏览器导出一张透明底白字 PNG，最长 32 个字，字形取决于本机字体。正式品牌标志请使用授权原稿。

选择字幕或字标时，重生按钮停用，导出不会替换原图或自动改写成片。
