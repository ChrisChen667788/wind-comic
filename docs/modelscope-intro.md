<!-- 由 scripts/gen-modelscope-intro.mjs 从 README.zh-CN.md 自动生成。请修改中文源文件后重新生成。 -->

<p align="center">
  <img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/banner.jpg" alt="Wind Comic — 一句话变完整短剧" width="100%" />
</p>

<h1 align="center">Wind Comic <sub><sup>v14.127.1</sup></sub></h1>

<p align="center">
  <b>把一场戏从剧本做到成片，改动一个镜头时保留其他镜头。</b><br/>
  在 3D 导演台排好站位与机位，复用角色和道具，逐镜检查，再导出带配音、字幕的 MP4。
</p>

<p align="center">
  <a href="#quick-start">零密钥试用</a> · <a href="https://github.com/ChrisChen667788/wind-comic/blob/main/docs/creator-guide.md">五类制作流程</a> · <a href="https://github.com/ChrisChen667788/wind-comic/blob/main/docs/DEPLOYMENT.md">部署与升级</a> · <a href="https://github.com/ChrisChen667788/wind-comic/blob/main/CHANGELOG.md">版本说明</a>
</p>

[v14.127.1](https://github.com/ChrisChen667788/wind-comic/tree/v14.127.1) · `ghcr.io/chrischen667788/wind-comic:14.127.1` <!-- release-tag -->

> 第一次使用可以导入《雨夜信号》，练习修改一个镜头。演示模式使用占位素材。下方《红雨衣》是独立制作的样片，真实生成按所选服务计费。

<p align="center">
  <a href="https://github.com/ChrisChen667788/wind-comic/blob/main/README.md">English</a> · <b>简体中文</b> · <a href="https://github.com/ChrisChen667788/wind-comic/blob/main/docs/MARKETING-zh.md">🔥 营销文案</a> · <a href="https://github.com/ChrisChen667788/wind-comic/blob/main/docs/llm-providers.md">🔌 接你自己的 LLM</a>
</p>
<p align="center">
  <sub>国内 AtomGit 托管(自动同步自 GitHub):<a href="https://atomgit.com/ChrisChen667788/wind-comic">atomgit.com/ChrisChen667788/wind-comic</a></sub>
</p>

<p align="center">
  <a href="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/CN.mp4"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/ZH.jpg" width="100%" alt="《红雨衣》 · 先排戏，再开机。" /></a><br/>
  <b>《红雨衣》 · 先排戏，再开机。</b><br/>
  <a href="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/EN.mp4">60s · English subtitles</a> · <a href="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/CN.mp4">中文配音与字幕</a> · <a href="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/Vertical.mp4">竖版</a> · <a href="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/Red-Coat.mp4">30 秒雨夜短片</a><br/>
  <a href="https://github.com/ChrisChen667788/wind-comic/raw/main/assets/promo/red-coat/CN-1080p.mp4">1080p</a> · <a href="https://github.com/ChrisChen667788/wind-comic/blob/main/assets/promo/red-coat/README.md">宣传物料</a><br/>
  <sub>3D 导演台实录 · 雨夜戏由 Seedance 2.5 生成 · MiniMax 与 MOSS 配音。</sub>
</p>

---

<!-- sponsor-slot:start -->
## 💎 赞助商

<table>
  <tr>
    <td width="190" align="center">
      <a href="https://metaso.cn/minimax-h3/?s=wind-comic" target="_blank" rel="noopener"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/sponsors/metaso.png" width="163" alt="秘塔科技 MetaSota"></a>
    </td>
    <td>
      <strong>视频生成 API｜秘塔科技</strong><br/>
      【MiniMax H3】视频生成1分钱一秒，我们准备了8000张GPU支撑服务：<br/>
      <strong>768P 低至0.01元/秒，1080P 低至0.016元/秒。</strong><br/>
      支持直出30秒视频、API 兼容 OpenAI 协议、ComfyUI，比本地部署还便宜。<br/>
      <strong>【HappyWan】限时折扣：5.8折！</strong><br/><br/>
      🎁 通过 <a href="https://metaso.cn/minimax-h3/?s=wind-comic" target="_blank" rel="noopener noreferrer">wind-comic专属链接注册</a>，即可领取赠送额度及专属优惠。
    </td>
  </tr>
</table>

---

<!-- sponsor-slot:end -->

## ✨ 为什么选 Wind Comic?

把剧本拆成镜头，给每一镜配好角色、场景和机位，再接上配音、字幕与剪辑。想改一处表演，可以只重拍那一段。

### 《云上邮局 · 第十三封信》

“我爸失踪十二年了。今天早上，他又敲了两下门。”

[![第十三封信，阿岚捧着一架纸飞机，点击看 82 秒有声短片](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/showcase/cloud-post/letter.jpg)](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/showcase/cloud-post/letter.mp4)

**[看完整版 · 01:22 · 普通话配音 · 中英字幕](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/showcase/cloud-post/letter.mp4)**　[读剧本和 20 格分镜](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/letter.md)　[看两镜如何接上](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/cloud-post.md)

从一句灵感到父女两人的 15 段对白。阿岚在木廊回头，到了夜航驾驶舱，还是那条红围巾。制作时用了同一张角色参考、上一镜的画面和锁定的台词。五段 MiniMax 视频与八张插画剪成 82 秒，故事可以跨过单次生成的时长限制。

---

## 🏗 系统架构

同一套引擎的三种视角。**在 GitHub 上打开即会动** —— 流动虚线 = 实时数据/控制走向,移动光点 = 在流水线里穿行的数据包。

<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/diagrams/architecture.png" alt="Wind Comic 系统架构图" width="100%" /></p>

<sub>**系统架构** —— 自上而下五层。**导演**把控制线穿过流水线上的 7 个 Agent(连导演自己共 8 个角色);**LLM 网关**零改码 DeepSeek → MiniMax 兜底;**12+ 媒体引擎**统一挂在一个路由后;最终全部落到**双驱动**(SQLite ⇄ PostgreSQL)平台。</sub>

<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/diagrams/sequence.png" alt="时序图 —— 一次成片请求的生命周期" width="100%" /></p>

<sub>**时序图** —— 一次「一句话 → 成片」请求的生命周期,时间自上而下。两个标志性环节:**Vision 质检自愈循环**(任何镜头 &lt; 70 分自动重生)+ **多引擎竞速**(Seedance / Kling / Veo / Vidu,第一条达标的片段胜出)。</sub>

<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/diagrams/dataflow.png" alt="数据流程图 —— 素材精炼厂" width="100%" /></p>

<sub>**数据流程** —— 素材精炼厂。一句话被逐级精炼(`TEXT → JSON → PNG → IMG → MP4`);每一级产物都落库(双驱动)+ 存档、可独立复用,任意一级都能单独重跑。</sub>

> 🎞️ 三张图都是**用代码手写的动画 SVG**,源文件在 [`assets/diagrams/`](https://raw.githubusercontent.com/ChrisChen667788/wind-comic/main/assets/diagrams/) —— 任意缩放都清晰、跟源码一起版本管理。*(GitHub 上动画生效;ModelScope 镜像用静态 PNG。)*

---

## 🆕 核心功能迭代

| 版本 | 创作环节 | 这一阶段能做什么 |
|---|---|---|
| [v14.47–14.51](https://github.com/ChrisChen667788/wind-comic/tree/v14.51.0) | **运镜布光** | 设置运镜关键帧，检查相机是否穿墙，按镜头保存布光。预览分辨率可自动调整，成片画幅不变。 |
| [v14.42–14.46](https://github.com/ChrisChen667788/wind-comic/tree/v14.46.0) | **对话构图** | 排一组正反打，检查越轴，并排比较四支镜头，再看竖版会裁掉谁。 |
| [v14.32–14.41](https://github.com/ChrisChen667788/wind-comic/tree/v14.41.0) | **模型复用** | 查找已有模型，比较不同精度，把副本送到 Blender 精修，再核对每镜的模型成本。 |
| [v14.21–14.31](https://github.com/ChrisChen667788/wind-comic/tree/v14.31.0) | **角色连戏** | 生成前看哪些人的参考图能送进模型，生成后对照相邻镜头，限定换角范围。 |
| [v14.11–14.20](https://github.com/ChrisChen667788/wind-comic/tree/v14.20.0) | **整季制作** | 先试制一集，按预算分批派发。对照上集结尾和下集开场，按集整理交付文件。 |
| [v14.1–14.10](https://github.com/ChrisChen667788/wind-comic/tree/v14.10.0) | **剧本拆镜** | 从创作简报或原稿开始，定位原文，局部改稿，逐场核对人物、台词与素材。 |
| [v14.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.0.0) | **项目交接** | 选用 v2 交接包，跨库保留字幕改字和时间调整。默认仍导出 v1。 |
| [v13.35](https://github.com/ChrisChen667788/wind-comic/tree/v13.35.0) | **3D 摆位** | 同一件道具入库一次，换机位、换场次都能继续用。 |
| v6–12 | **剪辑审片** | 多轨时间线、配音对口型、逐帧检视与片段重拍。 |

[按功能查版本](https://github.com/ChrisChen667788/wind-comic/blob/main/CHANGELOG.md) · [完整历史与修复记录](https://github.com/ChrisChen667788/wind-comic/blob/main/VERSIONS.md) · [升级与回退](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/DEPLOYMENT.md)

<details>
<summary>早期里程碑与当时的验收记录</summary>

| 阶段 | 交付 | 当时的测试结果 |
|---|---|---|
| v10 | 按角色配音、校正口型偏移、复用模板、设置项目预算 | **2135 单测**通过 |
| v12.49–12.80 | 电商与品牌广告制作，跨镜复用商品素材 | **2712 单测**通过 |

</details>

---

## 🎯 谁该用 Wind Comic?

| 你是... | Wind Comic 能给你什么 |
|---|---|
| **竖屏短剧创作者** (霸总 / 重生 / 战神 / 古装) | trope 感知的编剧, 第 1 镜钩子起手, 反转密度审计, cliffhanger 检测, 默认 9:16 |
| **内容营销团队** | 1 句 idea → 30 秒精修广告片, 角色跨镜一致, 中文字幕真烧入, 品牌安全负向 prompt |
| **独立电影人 / 视频创作** | Style Bible 锁全片画风, McKee 三幕结构, Logic Pro 风格多轨道时间线, 真 BGM 波形可编辑 |
| **漫画 / 漫剧工作室** | 剧本 → 你选画风的分镜, cref+sref+DNA 三重锁脸, 拖拽重排镜头, 单镜重生 |
| **教育 / 解说作者** | 节奏审计提醒"哪里太平", 每镜冲突分数, 钩子改进建议 |
| **开源开发者** | 3 行环境变量就能换 LLM (OpenAI / Claude / DeepSeek / 通义 / Kimi / OpenRouter / 本地 Ollama 全可用) |

---

## 🚀 创作工具

### 1. **多智能体分工**
导演规划故事 → 编剧按 McKee 写对白 → Style Bible 帧锁住整片视觉 → 角色师抽 8 维 **DNA 签名** → 分镜师渲染同时跑 Vision 审计 (<70 分自动重生) → 视频制片多引擎竞速 (Minimax / Veo / Kling) → 剪辑师按情绪节奏 j/l-cut + 烧入中文字幕.

### 2. **视觉一致性的秘密武器 — Style Bible Frame**
我们从 Director 的 plan 渲染**一张 canonical "key art" 帧**, 然后作为后续所有分镜的首个 `--sref` 注入. 效果: 6 镜画风像同一部剧, 不是 6 次 Midjourney 抽卡. (大多数竞品只有 2 帧滚动链, 第 6 镜根本不知道第 1 镜长啥样.)

### 3. **9:16 默认 + 12 个短剧 trope 模板**
Writer prompt 检测短剧 / 漫剧类型 → 切竖屏画布 + 注入经典钩子 (重生回到 N 年前 · 当街掌掴 + 秘密身份 · 系统提示音突响 等). McKee 三幕仍打底; trope 是表层.

### 4. **真正能用的中文字幕**
彻底解决 "AI 视频里的中文字幕变鬼画符" 问题: **从视频 prompt 里剥掉对白文字** (让模型不要尝试画字) + 加狠的负向 prompt (`--no text --no chinese --no captions`) + 后期用 ffmpeg `subtitles` filter 烧真字幕, 字体自动找系统 CJK (PingFang / Noto Sans CJK).

### 5. **锁脸三件套 = cref + sref + 8 维 DNA + Cameo Vision Retry**
不止参考图 hack: 每个角色的三视图过一次 Vision LLM 抽结构化特征 (眼型 / 下颌 / 发型 / 标志服饰 等), 作为自然语言锚点注入每个出场镜头 prompt. 加上 cameo-vision-retry: 某镜角色匹配度 <75 自动重生, cw 拉高重画.

### 6. **Logic Pro 风格多轨道时间线 + 实时协作**
- 3 轨道: 分镜 / BGM / 字幕
- **真 BGM 波形**用 Web Audio API decode (不是程序生成的假波形)
- **拖拽改时间 + 双边沿拉伸**改时长
- **自动吸附邻居** (0.4s 阈值) + 硬碰撞防重叠
- **实时多人协作**: Yjs awareness 画出对方光标, 头像下方显示对方在哪个 tab, Y.Map 锁防止两人编辑同段
- **项目邀请**支持只读 / 可评论 / 可编辑 三档权限

### 7. **真正能用的 Lipsync**
Kling lip-sync API 做口播口型, 自动 fallback 到 Sync.so / Hailuo. 流水线从 prompt 里剥掉对白让模型只画唇形 *运动*, 然后后期把唇形对齐到 TTS 音频.

### 8. **节奏 / 反转 / Cliffhanger 审计**
编剧完成后, 每镜按中文冲突词字典打分 0-10 + 检测情绪极性反转 + 检测 cliffhanger 关键词. 竖屏短剧 <2 次反转或第 1 镜冲突 <5 → 节奏 tab 弹警告 + 给改进建议.

### 9. **接你自己的 LLM**
所有文本 LLM 调用 (导演 / 编剧 / vision / 审计) 走一个 OpenAI 兼容 `chat/completions` 端点. 想换 DeepSeek / OpenAI / Claude (via OpenRouter) / 通义 / 本地 Ollama? **改 3 行 `.env` 完事, 0 改代码**. 完整矩阵见 [`docs/llm-providers.md`](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/llm-providers.md).

### 10. **9517 个单测全过, TypeScript 严格模式, 没有"敬请期待"**
上面列的每个功能都已经在 `main` 分支, 类型检查零错误, 单测覆盖, 你 `npm install && npm run dev` 就能在 `/projects/[id]` 看到.

---

## 🥊 跟竞品比

> 阵容核验 **2026-12-07**(九个调研 agent;下面每一处改动涉及的厂商事实另做了一轮独立复核;四张 Artificial Analysis 榜我本人实时读了一遍,开源星数全部走 GitHub API 取。台账见 [`docs/competitive/claims.json`](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/competitive/claims.json),本轮分析见 [`docs/COMPETITIVE-GAP-2026-12.md`](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/COMPETITIVE-GAP-2026-12.md))。**⚠️ 图生视频榜自 10 月那次核验后从 v1.1 换到了 v2.1,本 README 旧版本里的图生视频分数与下面这些不可直接比较;**文生视频仍是 v2.1(Kling 3.0 1080p Pro 固定为 1000)。T2V **带**音频:**Utopai X 1172**(无 API)= **Wan 3.0 1172** > MiniMax H3 768p 1163 > Hyperflow H3 1156(API「即将开放」)> Seedance 2.5 1151 = FLUX 3 Max 1151 > Gemini Omni Flash 1.2 1150 > MAGI-2 1149;Kling 4.0 第 11(1143),Veo 3.1 第 30(962)。T2V **不带**音频:HeyGen Video 1 1145 = MAGI-2 1145 > Utopai X 1144 > Hyperflow H3 1141 > MiniMax H3 Max 1139 > Wan 3.0 1138。图生视频带音频:**Seedance 2.5 1163** > MAGI-2 1162 > Utopai X 1151 > Boreal-H3 1144 > Seedance 2.0 1141 > Kling 4.0 1140 > MiniMax H3 768p 1136;Wan 3.0 第 16(1112),**Vidu Q4 Preview** 第 26(1028),Veo 3.1 第 32(952)。图生视频不带音频:MAGI-2 1154 > Utopai X 1147 > Kling 4.0 1134。**10 月以来变了什么。** **Kling 4.0** 现在调得到了(10 月发布,榜上列出 API 价格 $12.60/分钟),所以下表那一列从 Kling 3.0 换成 4.0:单次生成 3–30 秒、最多 10 个关键帧、9 种语言对白、15 个参考素材的上限里最多 7 个主体(Kling 官方模型指南)。**Gemini Omni Flash 1.2**(2026-11-05 正式发布)取代了 1.1:3–15 秒、720p $0.07/秒、多轮对话式编辑;12-03 起发给 1.1 的请求会被路由到 1.2。**MAGI-2**(Sand AI,2026-11-24)是新面孔:最长 30 秒、1080p、原生音频,图生视频带音频第 2。**Veo 3.1** 单次仍只生成 4、6 或 8 秒,它的 Extension 每步拼接 7 秒;没有 Veo 4。它的首尾帧模式写在接口文档里(`lastFrame`),下表那一格从 ❌ 更正为 ✅。**✅ Sora 2 API 已于 2026-09-24 按期停服**,OpenAI 没有宣布后继;本项目会自动把 Sora 从模型链里剔除(v12.173/207 起有防护,`tests/v12-452-sora-sunset-runtime.test.ts` 用假时钟真跑过这个分支)。
> **🔴 上一轮说过头了 —— 本轮把四条「独有」逐一收回(核验 2026-09-03)**。这不是被竞品追上,是**当初就说过头了**:① 「EDL/AAF 导出竞品独有」—— **Descript 早有** Timeline Export(Premiere XML · FCPXML · Reaper EDL · **Pro Tools/Logic AAF**);② 「唯一 MIT 开源可自托管的端到端短剧平台」—— **不成立**,`EvoLinkAI/ai-short-drama`(MIT + Docker + 小说→成片全链)同样满足,另有 LocalMiniDrama / Toonflow / huobao-drama 等多个活跃项目;③ 「BYO 多 provider 注册表独有」—— **PopShort.AI 已公开集成**跨厂商模型(Veo 3.1 / Kling / Seedance / Nano Banana Pro);④ 「节奏/反转审计竞品无对应项」—— **火山剧创**公开声称「多 Agent 校验 + 200+ 爆款镜头策略,智能优化冲突/反转/高潮」。**收窄之后仍然站得住的那条**:火山剧创是**生成内联优化**、Descript 有导出但无节奏审计也不开源 —— 截至 2026-09-03,**仍无一家同时具备「节奏审计固化为可拦截的独立工程门禁 + EDL/AAF 导出 + 开源自托管商用」**。请注意这比上一轮**窄**:上一轮写「节奏审计」,这一轮必须写「**独立可拦截门禁**」才成立。**⚠️ 2026-09-25 自查更正:这一条在 v12.455 之前与代码不符** —— 节奏审计当时只提示、不拦截(`writer-agent` 里的注释原话就是「非阻塞」)。v12.455 补上了真拦截:`PACING_GATE=block` 时,剧本不达标就在角色设计之前停下,不会因超时自动放行,续跑也绕不过去;请求里的 `pacingGate` 只能收紧、放松不了,要明确放行得带 `pacingOverride: true`(会在剧本资产里留痕);默认档仍是只提示(`warn`)。另外,三件套里「EDL 导出」一项在开源侧已不稀缺:[openframe](https://github.com/murongg/openframe)(AGPL)已能导出 FCPXML/EDL,CozyClay(AGPL)按其 README 能导出 OTIO 剪辑清单,[ArcReel](https://github.com/ArcReel/ArcReel)(AGPL,7.3k★)已定案做剪辑时间线模型。**2026-12-07 复核:仍没有一家三项齐备。**开源阵营规模(GitHub API,2026-12-07):OpenMontage **86.1k★**(AGPL;53 天前是 68.3k)、Toonflow 23.9k★(MIT)、ViMax **13.2k★**(MIT)、ArcReel 7.3k★(AGPL)、DramaClaw 6.6k★(Elastic 2.0,非 FOSS)、BigBanana 2.5k★(禁商用)、aid-studio 2.0k★(MIT,本轮新进)、CozyClay 1.9k★(AGPL)。最该盯的仍是 OpenMontage,它仍没有时间线文件导出(EDL/FCPXML/AAF)—— 它说的「edit decision list」只是交给 Remotion 渲染前的内部步骤。完整分析见 [`docs/COMPETITIVE-GAP-2026-12.md`](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/COMPETITIVE-GAP-2026-12.md)。
> **本项目接入复核于 2026-12-26**。下表厂商能力沿用 12 月 7 日的记录。本项目使用可灵 V3，设置 `KLING_MULTISHOT=1` 可启用符合分组条件的连续镜头。可灵 4.0 尚未接入。Vidu 默认 `viduq3-pro`，图生视频可设置 `VIDU_MODEL=viduq4-preview` 选用 Q4 Preview。Veo 续接要求镜头超过 8 秒。本次为本地验证，未调用付费引擎。
>
> **⚠️ 这一轮关于我们自己的发现,比任何竞品都要紧:** ① **我们拿代码里写死的型号去对厂商的下线公告 —— 因为吃过亏才知道,别的东西不会替我们发现。** provider 报错就落到下一家,所以默认值指向一个已停服的模型不会自己暴露;头两处都是别人指出来的。v13.24 起有一份从厂商自己的页面读来的下线清单,加一条拿代码和环境变量示例里全部型号去对它的测试。它第一次跑又找出四处;v13.25 接着把已公告停服日的那几个也换掉了。换上去的型号不是每个都用真实 key 调过(哪些没调,`VERSIONS.md` 里写着);这份清单只拦已经知道下线的,新的下线仍要有人去读公告。② **MiniMax image-01 只收一张主体参考图,不是四张。** 带多张的请求会被拒(2013)然后悄悄落到下一个引擎;v13.20 改为只发一张,多参考图的镜头交给接得下的引擎。③ 沿用 9 月的结论、本轮未重核:MiniMax H3 视频只能按量付费,Token Plan 的 key 会回落到 Hailuo-2.3,参考视频动作迁移用不了。
>
> <sub>*本轮怎么核的、推翻了什么:两位读榜的调研 agent 都报 Vidu Q4 Preview 不在新版图生视频榜上,我自己打开页面,它在第 26 位。下表有几格原先是错的,已更正:Veo 3.1 支持首尾帧;「motion brush」是 Kling 的功能,不是 Gemini 的;MiniMax 官方接口文档里没有按指令改片或对话式改片的端点(「Video Regeneration」是把 768P 升到 2K);ViMax 的论文和 README 都不支持「12-agent」这个数。Kling 4.0 的公开发布日和 API 开放日(10-15、10-28)只见于二手来源,所以只写月份;4K / HDR 是否已上线,Kling 自己的两个页面说法不一,两种都不写。星数取自 GitHub API,不用 agent 报的数;Novella AI 本轮找不到仓库,从名单里去掉。发版当天(12-08)四张榜又读了一遍,上面每个数字都没变。Elo 是竞技场快照,会随投票变动。*</sub>
> **先核对服务权限**。项目可以在本地整理 Midjourney 参考参数。普通订阅本身不授予自动化调用权限，详见 [Midjourney 官方规则](https://docs.midjourney.com/hc/en-us/articles/32013696484109-Community-Guidelines)。
> **试用与实际生成**。使用预构建镜像前须先设置私有签名密钥和演示密码。模拟试用不需要付费引擎。实际生成的质量、可用功能和费用取决于所选服务及账号权限。
> 结论不变:**生成层已是红海(且国内模型在领跑),Wind Comic 护城河在「制作/平台层」**——节奏审计、EDL/AAF、实时协作、发布预检、自托管、开源、BYO。

| 能力 | Veo 3.1 | Kling 4.0 | Seedance 2.5 | Gemini Omni Flash 1.2 | MiniMax H3 | ViMax (open-source) | **青枫漫剧 Wind Comic** |
|---|---|---|---|---|---|---|---|
| 一句 prompt 多镜叙事 | ⚠️ | ✅ 多镜,最多 10 个关键帧,单镜 30s | ✅ multi-shot native, 30s single take | ⚠️ 单段 3–15s,多镜叙事非强项 | ⚠️ (4~15s single take) | ✅ 多智能体 script→video | **✅ 8-agent script→edit pipeline** |
| 跨镜角色一致性 | ✅ | ✅ | ✅ up to 50 reference inputs | ✅ 多模态统一 | ✅ reference-to-video | ✅ character extractor agent | **✅ cref + sref + 8-dim DNA + vision retry** |
| 全片画风锁定 | ✅ | ✅ | ✅ | ✅ | ⚠️ | ⚠️ | **✅ Style Bible Frame** |
| 原生对白 + 音效 | ✅ | ✅ 9 语对白+口型,立体声 | ✅ | ✅ 4 模态原生一体 | ✅ 原生立体声 | ❌ 无配音模块 | **✅ per-character TTS + lip-sync** |
| 中文字幕真渲染(烧入) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ libass + open-license CJK font burn** |
| 竖屏短剧 trope | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ 12 templates + 9:16 default** |
| 实时协作时间线 | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ Yjs CRDT + Y.Map locks + cursors** |
| 可自部署 | ❌ | ❌ | ❌ | ❌ | ⚠️ 权重开放(排除美/欧/英/韩) | ✅ 本地部署(生成环节调云端 API,与我们相同) | **✅ Next.js + SQLite/Postgres** |
| 接你自己 LLM(OpenAI / Claude / DeepSeek / 本地) | ❌ | ❌ | ❌ | ❌(它自己就是模型) | ❌ | ⚠️ 需改代码 | **✅ 12+ providers via .env** |
| 开源 | ❌ | ❌ | ❌ | ❌ | ⚠️ 权重部分开放 | ✅ MIT | **✅ MIT** |
| 单镜改 prompt 重生 | ⚠️ | ✅ | ✅ 区域编辑(选时间点 + 圈画面,2.5) | ✅ 多轮对话式编辑 | ⚠️ 参考引导重生;官方接口文档里没有按指令改片的端点 | ✅ video-edit 端点 | **✅ + reference image upload** |
| 节奏 / 冲突审计 | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ v2 (v12.275): shot score + reversal detection **plus** conflict-curve shape (escalating / flat / front-loaded / no-climax), drag-segment localisation to exact shot ranges, opening-density check, and duration-rhythm analysis — every finding names the shots to fix** · optional hard gate `PACING_GATE=block` (v12.455; default only warns) |
| 可剪辑时间线导出(EDL / FCP7 XML) | ❌ | ❌ | ⚠️ 即梦可把素材送进剪映,但不是时间线 | ❌ | ❌ | ❌ | **✅ EDL (CMX 3600) + FCP7 XML (Premiere / DaVinci) + built-in multi-track timeline** |
| 智能剪辑(卡点 + 情绪节奏 + 一句指令调风格) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ beat-snap · emotion pacing · emphasis · transition aesthetics · "fast & hype/slow & lyrical" in one line (BYO LLM)** |
| 首尾帧锁定(image_tail 镜间衔接) | ✅ | ✅ | ✅ | ⚠️ 支持,仅 3–10s | ✅ (I2V) | ❌ | **✅ Kling FLF wired into main pipeline, per-shot tail-frame picker** |
| 多角色人脸卡司库(成片后可改) | ❌ | ✅ 每次生成最多 7 个主体 | ✅ 角色管理 | ⚠️ | ⚠️ | ❌ | **✅ 3-slot cast + cross-shot subject_reference injection** |
| 一键本地化(译稿 + 重配音) | ❌ | ⚠️ dub only | ❌ | ❌ | ❌ | ❌ | **✅ 8-lang translate → apply → re-TTS, honest degradation** |
| 按剧生成免版税 AI 配乐 | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ ElevenLabs Music → self-hosted ACE-Step / YuE → MiniMax fallback chain (v12.410; needs one of them configured — MiniMax music-2.6 is closed to new accounts)** |
| 逐镜可审计决策日志(引擎/成本/一致性) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ decision log + cost drill-down + quality score** |
| 情绪感知 TTS(映射到原生枚举) | ⚠️ | ⚠️ | ⚠️ | ❌ | ⚠️ | ❌ | **✅ CN emotion → MiniMax speech-2.8-hd enum, live A/B verified** |
| 口型接进主管线(对白镜自动触发) | ✅ | ✅ | ⚠️ | ⚠️ | ✅ 原生 | ❌ | **⚠️ Kling lip-sync — zh/en only (needs public video URL + audio ≥2s); ja/ko/ru degrade to none; honest skip on non-face** |
| 全站 i18n(中/英/日/韩/俄,全部 UI) | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ❌(是模型不是 app) | ❌ | **✅ 5-language core UI, ~400 keys (component-level string cleanup ongoing)** |

> **关于这张表**:本轮把它与英文 README 的对照表**合并到同一套列与行** —— 此前两份 README 各维护一张,中文那张还停在 `Seedance 2.0`、且把 Runway 的原生音频标成受限,而英文那张早已是 `Seedance 2.5` + `MiniMax H3`。**同一个事实两处各写各的,迟早对不上**,现已统一,并由 `tests/v12-401-competitive-cadence.test.ts` 锁住:两表行数或列头不一致即红。
> 原中文表独有的 **Runway Gen-4.5 / Grok Imagine 1.5 / HappyHorse-1.1** 三列未并入(新表多出 8 行,我没有逐项核实过的值可填)——它们连同 2026-08 那一轮新入场的 **Wan 3.0**(T2V+音频 Elo 榜首 1242,8 月 v1.0 标尺、与上方数字不可比 · 原生 30s)、**Vidu Q3**(国产唯一短剧工业化定位)、**PixVerse C1**,统一在 [`docs/COMPETITIVE-GAP-2026-08.md`](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/COMPETITIVE-GAP-2026-08.md) 的三列表里对比(**竞品单点最强 / 我们接了没有 / 我们用了多少**)。**编出来的对照表比没有对照表更糟**,所以宁可不填。

> ⚠️ 表示该 provider 有这能力但形态受限 (例如"只能在付费 Pro 档通过 UI 面板用").

---

## 🎬 实机截图

**《云上邮局》从剧本到分镜** · 在 Wind Comic v14.51.0 中，把两段原片的实帧放进示例工程，按「起风、放手、出山、回信」排成四格。第一格看表情，最后一格看纸飞机和鲸的大小对比。

<img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/showcase/cloud-post/board.jpg" width="100%" alt="四格分镜，每格下方都有画面描述、时长、景别、焦段和运镜" />

**同一批画面怎么复用？** 打开素材库，按角色找到阿岚，按场景找到青峰谷。分镜卡片带着镜号，改第三格时可以直接对照原图。

<img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/showcase/cloud-post/assets.jpg" width="100%" alt="素材库中的阿岚、青峰谷、四张分镜和一份剧本" />

[看四格剧本和摄影台](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/cloud-post.md) · [浏览早期界面图集](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/SCREENSHOTS-v12.425.md)

<details>
<summary>画幅、帧率和安全区在哪儿设置？</summary>

[分镜规格栏位置示例（旧版界面）](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v12-425/13-storyboard-specs.jpg)

画幅在创建项目时选择，格式条显示项目的 `projects.aspect`。成片帧率按格式条设置(24 / 25 / 30fps)，导出 EDL 和 AAF 时也用它计算时间码。色彩空间会写入后续的分镜图提示词。竖屏安全区辅助线仅供预览。

</details>

<details>
<summary>3D 导演台如何把场景变成构图参考</summary>

左图在导演台摆好桌椅和人物，右图用同一机位导出布局草图。

| 场景摆位 | 布局草图 |
|---|---|
| ![导演台中的人物与家具](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v13/03-stage-models.jpg) | ![同一机位下的前后遮挡](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v13/04-whitebox-layout-sketch.jpg) |

[模型复用与机位预演](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/stage-models.md)

</details>

---

## 🔀 网关路由策略

编剧与导演默认使用 `deepseek-v4-pro`，规划与校验使用通用模型。可用的备用引擎取决于本机配置。

| 能力 | 主引擎 | 补全 | 备用 |
|---|---|---|---|
| **通用 LLM**(规划 / 校验) | `claude-sonnet-4-6` | — | MiniMax |
| **视频** | `veo3.1-pro`(Veo 3.1 Pro) | Kling | **MiniMax Hailuo** |
| **图像** | `flux.1-kontext-pro`(`IMAGE_MODEL`,可换成 `flux-2-pro` 等) | Midjourney(`mj_imagine`) | **MiniMax image-01** |
| **配音 TTS** | MiniMax T2A(`speech-2.8-hd`) | — | — |
| **音乐 BGM** | ElevenLabs Music(`ELEVENLABS_API_KEY`) | 自托管 ACE-Step / YuE(`MUSIC_SELFHOST_URL`) | MiniMax music-2.6(新账号已停服)|

- **随时可换**:改 `.env.local`(`OPENAI_*` / `VEO_*` / `IMAGE_MODEL` / `MINIMAX_*`),0 改代码。详见 [`docs/llm-providers.md`](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/llm-providers.md)。

---

<a id="quick-start"></a>

## 🏁 快速开始

### 本机零 key 试用

无需付费 API。请在 Bash 中生成私有签名密钥并设置独立的演示密码，输入时不回显。

```bash
JWT_SECRET="$(openssl rand -hex 32)"
IFS= read -rs -p 'Demo password: ' DEMO_PASSWORD
echo
export JWT_SECRET DEMO_PASSWORD
```

在同一个终端启动预构建镜像。

```bash
: "${JWT_SECRET:?Missing signing key}" "${DEMO_PASSWORD:?Missing demo password}" && \
docker run -p 127.0.0.1:3100:3100 -v wind-comic-demo:/app/data \
  -e MOCK_ENGINES=1 -e JWT_SECRET -e DEMO_PASSWORD \
  ghcr.io/chrischen667788/wind-comic:latest
```

打开 <http://localhost:3100>，用 **`demo@qfmanju.ai`** 和刚设置的密码登录。请私下保存两项配置，重建容器时复用。用过旧版公开默认值的用户请更换两项配置，保留原数据卷并重建容器。更换签名密钥会使已有登录失效。

想直接看一个现成的示例工程,在「我的项目」页点 **「导入演示工程《雨夜信号》」**。

<a id="先试一场戏"></a>
<details>
<summary>先试一场戏</summary>

进入 **创作工坊**，粘贴下面四行，选 **只拆分镜**，再展开 **核对逐镜文本**。不用启动生成就能看到结果。

```text
场景：雨夜，末班车站
女儿：爸，是我。
△ 父亲从外衣口袋里取出一张旧照片，举到她眼前。
父亲：请问，你见过这个小姑娘吗？
```

按默认每镜 5 秒，得到 **3 镜、2 段台词，预计 15 秒**。第二镜只有取出照片的动作，先让观众看见照片，再听见父亲的问题。

<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/showcase/script-review.jpg" alt="实机拆镜预览。两句对白中间留出一镜无台词的动作。" width="720" /></p>

### 让观众同时看清两个人

在 [3D 导演台](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/stage-models.md)保持父女站位。用 **50 mm** 时，右侧的女儿几乎出画。换成 **35 mm**，两人都进了画面。先确定构图，再决定是否花钱生成。

<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/showcase/lens-CN.gif" width="840" alt="《红雨衣》排戏实录节选。站位相同，镜头从 50 mm 切到 35 mm。" /></p>

</details>

已有源码时，设置好上面两个变量后，也可在同一个终端直接用 Compose 启动。

```bash
docker compose -f docker-compose.demo.yml up
```

> ⚠️ **诚实声明**:demo 模式跑的是 `MOCK_ENGINES=1` 的确定性假引擎(SVG 分镜 / 纯色短片 / 正弦音),
> 用来展示**流水线与产品形态**,**不代表真实生成质量**。产物均带 mock 标识 ——
> 拿占位片冒充成片,正是这个项目一直在消灭的那种事。切换到真实引擎前，先关闭演示模式并检查各环节所需的服务与预算。

### 自托管:NAS / 家用服务器(Docker Compose)

实测可用的单机配置在 [`deploy/`](https://github.com/ChrisChen667788/wind-comic/blob/main/deploy/):[`docker-compose.yml`](https://github.com/ChrisChen667788/wind-comic/blob/main/deploy/docker-compose.yml) + [`.env.example`](https://github.com/ChrisChen667788/wind-comic/blob/main/deploy/.env.example)。
完整步骤、群晖说明与排障见 [`docs/DEPLOYMENT.md` →「Docker 与 NAS 自托管」](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/DEPLOYMENT.md#docker-与-nas-自托管)。

```bash
mkdir -p wind-comic && cd wind-comic
curl -fsSLO https://raw.githubusercontent.com/ChrisChen667788/wind-comic/main/deploy/docker-compose.yml
curl -fsSL  https://raw.githubusercontent.com/ChrisChen667788/wind-comic/main/deploy/.env.example -o .env
# 编辑 .env:JWT_SECRET=$(openssl rand -hex 32) 的结果、DEMO_PASSWORD=<你的密码>
mkdir -p data && sudo chown -R 1001:1001 data   # 容器以 uid/gid 1001 运行
docker compose up -d
curl http://localhost:3100/api/health           # {"ok":true,"checks":{"db":"ok","auth":"ok"}}
```

**硬件要求(v13.6 镜像实测)**

| | |
|---|---|
| 架构 | `linux/amd64` 或 `linux/arm64` —— **不支持 32 位 ARM**。不需要显卡(生成全走 API,ffmpeg 用 CPU)。 |
| CPU | 2 核即可;核数只影响最后合成成片的速度(6 镜 30 秒 720p:2 核约 16 秒,4 核约 10 秒)。 |
| 内存 | 空闲 **70–120 MB**。合成 6 镜 30 秒成片(转场 + 中文字幕 + 响度归一)时整容器峰值:**720p ≈ 0.95 GB**,**竖屏 1080×1920 ≈ 1.75 GB**。低于这个合成会被 OOM 杀(实测 768 MB 杀 720p、1 GB 杀竖屏)。实测最低能过 1 GB / 2 GB —— **建议给容器 720p 至少 1.5 GB、竖屏 1080p 至少 2.5 GB**。 |
| 磁盘 | 镜像下载约 **830 MB**、解压约 **3 GB**;另给 `data/` 留素材和成片的空间(10 GB 以上比较从容)。 |

**首页能打开、登录不了?** v13.11 起登录页会直接说是哪里配错了、怎么修(接口返回 503,`reason` 见下表;之前是一个不带说明的 500)。`docker logs wind-comic` 里也有对应的一行:

| 登录页提示(`reason`) | 日志 | 原因 | 修法 |
|---|---|---|---|
| 服务端数据库打不开(`db_unavailable`) | `[db] 数据库打不开(SQLITE_CANTOPEN: unable to open database file)` | `data/` 属于 NAS 上你的账号(群晖默认 `1026:100`),容器用户是 `1001:1001`,写不进去 | `sudo chown -R 1001:1001 data`,或把 `./data` 换成命名卷;然后重启容器 |
| 服务端没配置 JWT_SECRET(`jwt_secret_missing`) | `[auth] JWT_SECRET 未设置` | 没设 `JWT_SECRET` | 用 `openssl rand -hex 32` 生成后填进 `.env`,重建容器 |
| 服务端没配置 JWT_SECRET,现在是公开占位值(`jwt_secret_weak`) | `[auth] JWT_SECRET 是公开占位/弱默认值` | `JWT_SECRET` 用了示例里的占位串 | 同上,换成真随机串 |
| 服务端连不上数据库(PostgreSQL)(`db_unreachable`,仅 `DB_DRIVER=pg`,v13.12 起) | `[db] PostgreSQL 连不上或没配好(ECONNREFUSED)`(或 `28P01` 密码错、`3D000` 库不存在、`database_url_missing` 等) | `DATABASE_URL` 写错或没设;PG 没起来或从容器里访问不到(容器里的 `localhost` 是容器自己);账号密码或库名不对 | 改对 `DATABASE_URL` 或把 PG 起来;改了环境变量要重建容器 |

容器健康检查探 `/api/health`(v13.6 起;数据库可读写 + JWT 密钥可用,原因代码与上表相同),这几种情况都会显示 **unhealthy**,不会出现「容器绿着、谁都登不进去」。开了 `PIPELINE_QUEUE=1` 时库打不开也不再让整站 500(v13.11 前连首页都打不开)。

**首次登录与首次创作**:第一个账号是 `demo@qfmanju.ai`,密码就是 `DEMO_PASSWORD`(事后补设再重启,密码会自动改成它)。注册默认要邀请码,设 `BETA_INVITE_REQUIRED=false` 可关(只在你信任的内网里这么做)。新账号是免费档,**月预算 ¥5**,而一部真引擎成片的预检估价是 ¥11.6–18.8(默认 8 镜,视视频引擎而定),会被直接拦下 —— 到 `/dashboard/usage` 把「月预算 ¥」调高即可(输入框失焦即保存)。
**局域网里的其他设备**直接打开 `http://<NAS 局域网 IP>:3100` 就能登录和创作 —— v13.5 起会话 cookie 只在请求是 HTTPS 时才加 `Secure`(`COOKIE_SECURE=auto`,默认值)。纯 HTTP 下会话令牌明文传输,只在你信任的内网这样用;**从公网访问请放到 HTTPS 后面**(Caddy / Traefik,或转发 `X-Forwarded-Proto` 的 nginx)。详见 [`docs/DEPLOYMENT.md` →「会话 Cookie 与 HTTPS」](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/DEPLOYMENT.md#12-会话-cookie-与-https)。

### 完整安装(真引擎,从源码跑)

```bash
# 1. 拉代码 + 装依赖
git clone https://github.com/ChrisChen667788/wind-comic.git
#    国内网络可改用 AtomGit 镜像(含 LFS 视频):
#    git clone https://atomgit.com/ChrisChen667788/wind-comic.git
cd wind-comic
npm install

# 2. 配置 (3 行必填, 换 LLM provider 看 docs/llm-providers.md)
cp .env.example .env.local
# 编辑 .env.local:
#   OPENAI_API_KEY=sk-...
#   OPENAI_BASE_URL=https://api.openai.com/v1     # 或任何 OpenAI 兼容 provider
#   OPENAI_MODEL=gpt-6-luna                        # 或任何 OpenAI 兼容的模型,比如经 OpenRouter

# 3. 启动
npm run dev                # Next.js on :3000
# (可选) 开第 2 个终端跑实时协作:
npm run dev:ws             # Yjs WebSocket server on :1234

# 4. 浏览器打开 http://localhost:3000 开始创作
```

**最低 LLM 要求**: 任何 ≥24B 参数 + 能稳定输出 JSON 的模型. 实测跑通过的有 OpenAI、Anthropic、DeepSeek、通义千问、MiniMax、智谱 GLM、Kimi 各家的模型;各家现行的型号 ID 见 `docs/llm-providers.md`。

**可选引擎** (没配也能跑, 自动 fallback):
- `MINIMAX_API_KEY` — image-01 / Hailuo-2.3 视频 / speech-2.8-hd TTS / music-2.6 BGM(新账号已停服,配乐请配 `ELEVENLABS_API_KEY` 或 `MUSIC_SELFHOST_URL`)
- `KELING_API_KEY` — Kling Master 4K + 首尾帧融合 + 嘴型对齐
- `VIDU_API_KEY` — Vidu Q3 (16s 长片)
- `VEO_API_KEY` — Veo 3.1-fast 视频备选
- `GROK_API_KEY` — xAI Grok Imagine 1.5(文生/图生视频,原生音频;BYO —— 2026-06 图生视频榜首,配了即顶为主选)
- `JIMENG_AK` / `JIMENG_SK` — ByteDance Seedance 2.0(火山引擎 CV;多图参考 + 原生音画;2026-06 文生视频第三;BYO)
- `LTX_API_KEY`(或 `FAL_KEY`)— LTX-2.3(Lightricks 开源权重,文生视频次席;可经 `LTX_BASE_URL` **自托管**;BYO)
- `GEN_CONCURRENCY` / `GEN_CONCURRENCY_VIDEO` · `_STORYBOARD` · `_SCENE` — 分阶段生成并发(默认 2,上限 8)。⚠️ 视频并发越高越快,但会弱化关键帧链衔接(第 N 镜取第 N-1 镜真末帧)——需强衔接时维持低并发(1–2)。
- `SYNCSO_API_KEY` / `HAILUO_API_KEY` — 嘴型对齐备选 provider

---

## 🤝 贡献

可以从[新手任务](https://github.com/ChrisChen667788/wind-comic/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)或[本地验证](https://github.com/ChrisChen667788/wind-comic/blob/main/BUILDING.md)开始。反馈和复测可直接在 [中文反馈入口](https://github.com/ChrisChen667788/wind-comic/blob/main/CONTRIBUTING.md) 提交，代码 PR 统一交到 GitHub。详见[维护分工与响应目标](https://github.com/ChrisChen667788/wind-comic/blob/main/MAINTAINERS.md)。

1. **不要破坏多 Agent 契约.** 每个 agent 输入输出 shape 在 `types/agents.ts`.
2. **测试是底线.** Vitest 9517/9517 必须保持绿. 新加 lib/service 必须配测试.

详见 [`CONTRIBUTING.md`](https://github.com/ChrisChen667788/wind-comic/blob/main/CONTRIBUTING.md) — 仓库贡献指南.

---

## 📚 文档

- [`docs/llm-providers.md`](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/llm-providers.md) — 3 行 env 换 LLM provider
- [`docs/SCREENSHOTS.md`](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/SCREENSHOTS.md) — 模块截图清单
- [`docs/MARKETING-zh.md`](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/MARKETING-zh.md) · [`docs/MARKETING-en.md`](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/MARKETING-en.md) — 营销文案
- [`ROADMAP.md`](https://github.com/ChrisChen667788/wind-comic/blob/main/ROADMAP.md) — 完整 sprint changelog (v2.10 → v6.7) · [`VERSIONS.md`](https://github.com/ChrisChen667788/wind-comic/blob/main/VERSIONS.md) — 版本历史总表
- [`docs/COMPETITIVE-GAP-2026-05.md`](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/COMPETITIVE-GAP-2026-05.md) — 对当时几家生成层头部的诚实分析(2026-05)

---

## 📄 License

MIT. 用它 / fork 它 / 拿它创业. 唯一请求: 你做了酷功能就提 PR 回来.

---

<p align="center">
  Built with ❤️ — 我们相信 AI 生成的剧应该像剧, 不是科技 demo.<br/>
  <a href="https://github.com/ChrisChen667788/wind-comic/stargazers">⭐ Star 一下</a> 如果 Wind Comic 给你省了一周.
</p>
