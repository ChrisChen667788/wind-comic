# 竞品功能缺口 · 2026-09 轮

> ⏳ **这是一份历史轮次的分析,不代表当前状态。** 最新一轮见 [`COMPETITIVE-GAP-2026-12.md`](./COMPETITIVE-GAP-2026-12.md)(结论台账:[`competitive/claims.json`](./competitive/claims.json))。
> 保留它是因为**每一轮的结论都是下一轮的可证伪假设** —— 要判断某条判断是变准了还是变错了,得看得见它当初是怎么写的。

> 基础:[COMPETITIVE-GAP-2026-08.md](./COMPETITIVE-GAP-2026-08.md) · 结论台账 [`competitive/claims.json`](./competitive/claims.json)
> 本轮核验 **2026-09-02 → 09-03**(上一轮 2026-08-31)。
> 方法:**8 视角并行联网调研 + 26 条高风险数值独立二次检索复核 + 上轮 12 条可证伪断言逐条证伪检验**(45 个 agent 全部完成)。
> 范围:只列**能在 v12.415 ~ v12.440 内交付**的,不重复已落账项。

---

## 0. 本轮最该记住的一句话

**四条我们对外宣称的「独有」,本轮被逐一推翻。** 不是被竞品追上,是**当初就说过头了**。

---

## 1. 被推翻的「唯一性」宣称(已在 README 改口)

| 我们此前的说法 | 本轮核实到的事实 | 来源 |
|---|---|---|
| EDL/AAF 导出竞品独有 | **Descript 早有** Timeline Export:Premiere XML · FCPXML · Reaper(EDL)· Audition SESX · **Pro Tools/Logic(AAF)** | [help.descript.com](https://help.descript.com/hc/en-us/articles/10255813481613-Timeline-exports) |
| 唯一 MIT 开源可自托管的端到端 AI 短剧平台 | **不成立**。`EvoLinkAI/ai-short-drama`(MIT + Docker + 小说→剧本→分镜→图→视频→配音→成片)同样满足;另有 LocalMiniDrama / Toonflow / huobao-drama / dramai / FastMovieAI 等多个活跃项目 | [github.com/EvoLinkAI/ai-short-drama](https://github.com/EvoLinkAI/ai-short-drama) |
| BYO 多 provider 注册表独有 | **PopShort.AI 已公开集成**跨厂商模型(Veo 3.1 / Kling 2.6·3.0 / Seedance 1.5 Pro·2.0 / Nano Banana Pro) | digitalizelife.com |
| 节奏/反转审计竞品无对应项 | **火山剧创**公开声称「多 Agent 校验机制 + 200+ 爆款镜头策略,智能优化冲突/反转/高潮三大节点」 | [developer.volcengine.com](https://developer.volcengine.com/articles/7622325633040793641) |

> **改口后仍然站得住的那条**(已按此收窄写法):
> 火山剧创是**生成内联优化**,Descript 有导出但无节奏审计也不开源 ——
> 截至 2026-09-03,**仍无一家同时具备「节奏审计固化为可拦截的独立工程门禁 + EDL/AAF 导出 + 开源自托管商用」**。
> 注意这是**比上一轮更窄**的断言:上一轮写的是「节奏审计」,这一轮必须写成「**独立可拦截门禁**」才成立。
>
> **⚠️ 2026-09-25 自查更正**:这条收窄断言在 v12.455 之前**与代码不符** —— 节奏审计只提示不拦(`services/agents/writer-agent.ts` 注释「非阻塞」),全仓没有任何地方拿审计结果做拦截。v12.455 补上真拦截(`lib/pacing-gate.ts`):`PACING_GATE=block` 时不达标就在角色设计之前停下,不超时放行,续跑绕不过去,请求字段 `pacingGate` 只能收紧(明确放行须带 `pacingOverride: true`,会留痕),测试断言「下游确实没被调用」(`tests/v12-455-pacing-gate.test.ts`)。默认档仍只提示。
> 同日核查:开源的 [openframe](https://github.com/murongg/openframe)(AGPL)已有 FCPXML/EDL 导出,[ArcReel](https://github.com/ArcReel/ArcReel)(AGPL,5,170★)2026-09-24 定案做剪辑时间线 —— 三件套仍无一家同时具备,但「EDL 导出」一项在开源侧已不稀缺。

---

## 2. 上轮 12 条断言的证伪结果

| 断言 | 结论 | 要点 |
|---|---|---|
| C2 生成层已红海、开源进不了第一梯队 | **❌ 推翻** | Wan 2.7(Apache 2.0)、LTX-2.5(宽松商业许可)已进第一梯队;LTX-2 在 AA 榜 I2V 第 3 / T2V 第 4,**高于闭源 Sora 2 Pro** |
| C3 BYO 能把竞品进步都吸收进来 | ⚠️ 收窄 | **Seedance 2.0 海外 API 曾被中止**(2026-03,华纳/迪士尼/网飞/派拉蒙集体停止函,纠纷未和解)—— 「授权禁止第三方编排」已真实发生在榜首模型上 |
| C6 MJ `--cref` 已失效 | ⚠️ 收窄 | MJ 侧确认:V7 起 `--cref` **被静默忽略**;当前默认已到 **V8.2**。我方 v12.404 已代码级修复。**v12.428 尝试真机验收,结论:做不了 —— 网关当前无 MJ 渠道**(提交得到「模型 mj_imagine 无可用渠道」;一条不带任何特殊参数的 prompt 报同样的错,故属渠道级而非参数级;`/v1/models` 返回 629 个模型、MJ 相关 0 个)。顺带发现:健康页此前把网关报成 `ok` 且 **MJ 根本不出现在列表里**,用户只有真去生成才知道它是死的 —— v12.428 已加免费的通道探测(取模型清单,不提交任务)。**参数是否被 MJ 真正采纳仍未验证**,待有可用渠道再做 |
| C8 上手门槛是最大劣势 | ⚠️ 收窄 | v12.414 已给出一条命令的零 key 试用;但仍无预构建镜像 |
| C1 / C4 / C5 / C7 / C9 / C10 / C11 | ✅ 仍成立 | 其中 **C7(特色能力闲置)本轮被 agent 逐处 grep 证实**,直接催生 v12.409 |
| C12 二次复核的价值 | 未可验证 | 但本轮**又推翻了 12 条**,包括四条自家宣称 —— 事实上比上轮更有力 |

---

## 3. 竞品单点最强 / 我们接了没有 / 我们用了多少

| 能力 | 竞品单点最强 | 我们接了没有 | **我们用了多少** |
|---|---|---|---|
| 原生单镜时长 | Seedance 2.5 / Wan 3.0:**30s 原生**(非拼接) | ❌ 无 30s 端点 | — |
| 开源自托管生成 | Wan 2.7(Apache 2.0,1080p/15s/原生音频,4090 可跑)· LTX-2.5(16GB 显存) | ✅ **v12.411 已接**(通用适配器) | **v12.428 已按契约起桩验通**(同步 + 异步轮询两条路,localhost 不被 SSRF 挡),仍待用户配 `SELFHOST_VIDEO_URL` 接真端点 |
| 视频原生同步音频 | MiniMax H3:2K + 32kHz 立体声 + 11 语言口型 | ✅ **v12.402 已切 H3/V2** | 默认已翻,套餐不支持则告警回落 |
| 长镜拼接 | Veo Scene Extension(单次仍 8–10s) | ✅ v12.407 | ✅ **v12.409 已接进主管线**(此前零调用) |
| 局部重绘 | Flux Kontext($0.04/张,最成熟) | ✅ 早已接 | ✅ **v12.409 已接进重生端点**(此前零调用) |
| BGM | ElevenLabs Music($0.15/min,API+商用最完整)· ACE-Step 1.5(MIT,可自托管) | ✅ **v12.410 兜底链** | 断服已解除 |
| 帧内中文文字渲染 | Seedream 5.0(Glyph-Aligned ByT5,$0.04/张)· Qwen-Image 2.0 | ❌ **真缺口**(libass 是后期叠加,不等于生成层字体嵌入) | — |
| 真人脸唇形重塑 | Sync.so Lipsync-2-Pro(任意语言,含免费层)· Kling 口型(**5 语言**,非 20+) | ⚠️ Kling 已接、**子功能零调用** | 0 |
| 多参考图同帧锚定 | GPT Image 2:**16 路** · Nano Banana Pro:14 图双通道 · Seedream 5.0 Lite:14 图 | ⚠️ 近似(拼合图 + 空间词) | 覆盖率未知 |
| 独立评分 grader | Anthropic Outcomes 实测 **+8–10pp** | ✅ **v12.412 配置就位** | 默认仍自评(如实告警) |
| 节奏审计为独立门禁 | 火山剧创是生成内联,非可拦截门禁 | ✅ **v12.455 起可真拦**(`PACING_GATE=block`;此前只提示,本表曾写错) | 默认只提示 |
| Style Bible / 8 维 DNA | **8 家竞品逐项核对后仍无对应** | ✅ | ✅ |

---

## 4. 优势 / 劣势(收窄后的诚实版本)

### 仍然站得住的优势
- **Style Bible 关键帧锁画风**:8 家已调研竞品(火山剧创 / AniShort / DramaClaw / OpenMontage / ViMax / Toonflow / EvoLinkAI / PopShort.AI)中无对应功能;
- **角色 8 维 DNA + cameo vision retry**:竞品的角色一致性是生成内联权重,无结构化描述 + retry 机制;
- **节奏审计可设为独立拦截门禁**(而非生成内联优化)—— v12.455 起 `PACING_GATE=block` 真拦(不达标在角色设计前停下、不超时放行);**此前这里写的「可拦截」与代码不符**,默认档至今仍只提示;
- **结构化剪辑时间线导出**(EDL / FCP7 XML + 内置多轨时间线):Seedance/即梦、可灵、TapNow、OiiOii 均无(2026-09-25 核查),但开源 [openframe](https://github.com/murongg/openframe) 已有 FCPXML/EDL、ArcReel 已定案做时间线 —— 窗口在收窄;
- ~~5000+ 单测 + 十道入库门禁:全赛道无竞品公开同等测试密度~~ **2026-09-25 收回**:开源的 [ArcReel](https://github.com/ArcReel/ArcReel)(AGPL,5,170★)有 822 个测试文件(本仓 631 个),CI 另有 basedpyright 类型检查、import-linter 分层检查、zizmor 安全审计和 `audit_tests --check` 测试卫生门禁(与本仓 fake-green-gate 同一思路)。测试密度只能当可信度叙事,不是独有优势。

### 不粉饰的劣势
1. **帧内中文文字渲染缺失** —— 漫剧对白框、片头字卡是短剧垂直场景的核心需求,libass 后期叠加替代不了;
2. **真人脸唇形重塑为零** —— Kling 口型已接但子功能零调用,Sync.so 未接;
3. **仍无预构建 Docker 镜像** —— v12.414 已把门槛压到一条命令,但仍需本地 build;
4. **多参考图路数落后** —— 竞品已到 14–16 路,我们是拼合图近似;
5. **四条「独有」被推翻** —— 说过头本身就是一种劣势:它会让人低估真实竞争强度。

---

## 5. 迭代方案(融入 ROADMAP Batch L,v12.415+)

### P0 · 说过头的话要先收回
- **v12.415**:README / ModelScope 全面改口 + 本文档 + claims 台账刷新(**本版**)。

### P1 · 补真缺口
- **v12.416**:接 **Seedream 5.0 Lite**($0.04/张)补帧内中文文字渲染 —— 片头/字卡/对白框;
- **v12.417**:激活 **Kling 口型同步**(5 语言)+ 评估 Sync.so(任意语言,含免费层);
- **v12.418**:**多参考图路数**从拼合近似升到官方分通道(GPT Image 2 / Nano Banana Pro)。

### P2 · 把已配置的真正用起来
- **v12.419**:独立 grader **默认指向另一家模型**(现在配置就位但默认仍自评);
- **v12.420**:自托管端点出**一份可直接用的 Wan 2.7 / LTX-2.5 推理包**(现在只有契约,用户仍要自己包一层)。

### P3 · 长期
- **v12.421+**:预构建 Docker 镜像 + `docker pull` 一行起;
- **v12.422+**:30s 原生单镜(等国产端点开放 API 或自托管权重跑通)。

---

## 6. 本轮明确**不做**的
- 不接 **Seedance 2.5**(质量最强之一,但**好莱坞六大停止函纠纷未和解**,接入有法律风险);
- 不自研生成模型(理由变了但结论不变:现在是**开源权重已够好**,自研没有意义);
- 不做多平台自动投放(越过「制作工具」边界)。

---

## 7. 下一轮(最晚 2026-09-17)必须重验的
- Seedance 版权纠纷是否和解 / 是否再次中止 → 直接决定 C3;
- MJ **V8.2** 下 `--oref` 的真机出图验收(v12.404 只做了代码级修复);
- Wan 2.7 / LTX-2.5 是否已被我们真正跑通(现在只有契约);
- `EvoLinkAI/ai-short-drama` 等新竞品的七维能力复查(它推翻了我们的唯一性宣称,要持续盯)。

---

## 8. 追加一轮:2026-09-19 复核 + 2026-09-22 发版前重核(v12.452)

> 方法:9-19 四视角并行联网重验 18 条旧断言 + 35 个硬指标独立复核;9-22 发版前,把**变化最快**的部分(榜单、停服日期、星数、计费、权重、默认版本)**由两名独立核对者分别抓取再对账**。
> 台账:[`competitive/claims.json`](./competitive/claims.json)(本轮后 30 条)。

### 8.1 榜单(2026-09-22,两人逐名次一致)

| 榜 | 前五 |
|---|---|
| T2V 带音频 | Gemini Omni Flash **1233** · Wan 3.0 1229 · MiniMax H3 Max 1227 · MiniMax H3 1220 · Seedance 2.0 720p 1210 |
| T2V 不带音频 | **Wan 3.0 1336** · Gemini 1330 · MiniMax H3 1302 · HappyHorse-1.0 1287 · HappyHorse-1.1 1272 |
| I2V 带音频 | **MiniMax H3 Max 1195** · MiniMax H3 1181 · Gemini 1177 · HiDream-O1-Video 1176 · Seedance 2.0 720p 1174 |
| I2V 不带音频(本轮新识别) | Gemini 1369 · Wan 3.0 1361 · Bach 1.0 Pro 1359 · MiniMax H3 1354 · PixVerse V6 1337 |

与 9-19 相比**四张榜逐名次无变化**。两张不带音频的榜第 6–8 名因页面动态渲染未抓到,**没有补数**。

### 8.2 状态项:全部与 9-19 一致

- **Sora 2 API** 仍定于 **2026-09-24** 停服,官方弃用页无延期(9-22 距停服 2 天,接口仍可调用)。
- **OpenMontage** 60.8k★ / AGPL-3.0;**仍无** EDL/AAF 导出,**仍无**可拦截的节奏审计门禁 —— 收窄后的那条护城河断言(C1)继续成立。
- **MiniMax H3 / H3 Max** 仍**只能按量付费**:官方定价页明写 Token Plan 不覆盖(768P $0.08/秒、2K $0.13/秒)。
- **Wan 3.0** 仍无开源权重(HuggingFace `Wan-AI` 组织下 27 个模型全是 2.2 系),API-only。
- **Midjourney** 默认版本仍是 **V8.2**。
- **Kling 3.0** 单次最长 15 秒、**Seedance 2.5** 单次最长 30 秒,两者公开 API 均已可用。
- **新入场者:无**(9-19→9-22 三天内未发现任何尚未收录的新竞品;检索覆盖模型时间线、发布追踪站与中文周观察)。

### 8.3 本轮被我们**自己**推翻的旧断言

| 断言 | 结果 |
|---|---|
| C5 配乐缺口 | **已推翻** —— v12.410 的 ElevenLabs → 自托管 ACE-Step/YuE → MiniMax 兜底链已接进剪辑 agent |
| C10 Vidu 模型未钉 | **已推翻** —— v12.403 两条调用路径收成一条 |
| C15 画内中文 | **已推翻** —— v12.416 seedream 已按「有确切文字」主动路由 |
| C9 的核心「2.3 仍是默认」 | **已推翻** —— v12.402 起默认已是 H3(但套餐调不动,见 8.2) |

### 8.4 新立 12 条(C19–C30)

覆盖:OpenMontage 增速、C8 的 Docker 缺口已关闭、「+214% 增速」这个数字**查无来源**、可灵多镜连贯仍零调用、Veo 续接触发条件过窄(只有 >8s 的镜头才走得到)、Sora 回落的真机验收、Wan 3.0 权重、MiniMax Fast 兜底仍停在 Hailuo-2.3-Fast、ElevenLabs 配乐无真机冒烟、qwen-image 是死配置、可灵日韩口型被门禁多拦一步、MJ V8 Edit Model 尚未评估。

> 其中两条本轮**当场改正**:qwen-image 原判「选中会抛异常」说过头了 —— 它根本不可能被选中(图像路由的候选里没有它),真问题是死配置加误导文案;Sora 回落由 v12.452 用假时钟真跑锁住,只剩停服后的真机验收要等有 Sora 配置的部署反馈。

## 9. 追加一轮:2026-10-09 复核(v13.0 大版本同步)

**怎么核的**:三路调研 agent(榜单与新品 / 33 条旧断言重验 / 国产与开源)+ 一名独立核对者;之后本人在浏览器里实时读了 Artificial Analysis 两张榜的四个分类,开源星数全部走 GitHub API。

**这一轮推翻了什么**(都是调研 agent 报的,没进 README):

| agent 报的 | 一手来源 | 结论 |
|---|---|---|
| ViMax 约 2.7k★ | GitHub API 12,589★ | 推翻 |
| ArcReel 约 1.3–2.3k★ | GitHub API 5,400★ | 推翻 |
| DramaClaw 约 1,488★ | GitHub API 6,795★ | 推翻 |
| Grok Imagine Video 1.5 Lite「约 10-01 发布」 | 榜面写 Aug 2026;10-14 复查时追踪站分别写 10-01、10-08 | **存疑**(来源互相矛盾,不写发布日;10-09 记为「推翻」是错的) |
| Gemini Omni Flash 1.1 带音频 1115、Wan 3.0 1157 | 榜面 1113 / 1156 | 更正(核对者已抓到) |
| Vidu Q4 Preview「$0.014/s 起」 | 单一报道;榜面 $5.04/min@1080p | 两个数都不进表 |

**榜单**:文生视频榜升级为 AA-Video-T2V v2.0(Kling 3.0 1080p Pro 固定为 1000),旧数不可比 —— 带音频 Wan 3.0 1156 > Utopai X 1149(无 API)> Seedance 2.5 1143 > MiniMax H3 768p 1137 > MiniMax H3 Max 1130 > FLUX 3 1128;Gemini Omni Flash 1.1 第 8(1113),Veo 3.1 第 19(962)。不带音频 Wan 3.0 1127 > MiniMax H3 Max 1117 > MiniMax H3 1116。图生视频(仍 v1.0)带音频 MiniMax H3 Max 1195 > MiniMax H3 1181 > Vidu Q4 Preview 1179 > Gemini Omni Flash 1178;不带音频 Gemini 1368 > Bach 1.0 Pro 1362 = Wan 3.0 1362 > MiniMax H3 1356。

**新品**:Kling 4.0 已官宣(30s / 4K / 15 路参考),完整版定在 10 月、Flash 版 9-28 起小范围内测,API 价格未公布 —— 对照表那一列仍写 Kling 3.0。Vidu Q4 Preview(10-07):15 张参考图 + 3 段参考音频、2K/4K 10-bit、1–16s。Utopai X:榜上第 2,无 API,对我们不是可接的引擎。

**三列(竞品有什么 / 我们接了没有 / 我们用了多少)里新冒出的一格**:Vidu Q4 —— **我们没接**,Vidu 接入仍钉在 viduq3 系列。登记为 C34。

**护城河边界(C1 / C33)**:仍成立。OpenMontage 65.6k★ 没有时间线文件导出(它说的 edit decision list 是交给 Remotion 渲染前的内部步骤);ArcReel 时间线格式调研(#2671)已关,但仓库里仍搜不到 FCPXML/OTIO 代码或 PR。

**Sora 2 API**:已于 2026-09-24 按期停服。停服后的真机 fallback 验证仍缺(C24)。

## 10. 追加一轮:2026-10-14 / 10-15 发版前重读

10-09 那轮之后停了 5 天才发版,发版前重读了一遍,**两张榜都又换了版本**,10-09 的分数全部作废:

- 文生视频 **v2.0 → v2.1**(Kling 3.0 1080p Pro 仍固定 1000):带音频 Wan 3.0 1173 > Utopai X 1166 > Seedance 2.5 1159 > MiniMax H3 768p 1158 > MiniMax H3 Max 1156 > FLUX 3 1145;Gemini Omni Flash 1.1 第 8(1132),Veo 3.1 第 20(968)。不带音频 Wan 3.0 1134 > MiniMax H3 768p 1121 > MiniMax H3 Max 1117。前六名次序没变,分数整体上移约 15–17。
- 图生视频 **v1.0 → v1.1**:带音频 MiniMax H3 768p 1141 > Seedance 2.5 1139 > Gemini Omni Flash 1.1 1134 > Wan 3.0 1127 > MiniMax H3 Max 1124 —— 洗牌最大。**10-09 还排第 3 的 Vidu Q4 Preview 不在 v1.1 榜上**(取消「隐藏研究预览」后也没有)。不带音频这张数字与 10-09 相同。页面写着 I2V v2.1 即将上线。
- Kling 4.0:仍没有 API,Kling 开发者价目表仍只有 3.0 系列(多为第三方来源,未找到 Kling 官方的 API 日期)。
- 星数(GitHub API,10-14):OpenMontage 68,167(5 天 +2.5k)、ViMax 12,660、DramaClaw 6,282(比 10-09 的 6,795 少了约 500)、ArcReel 5,497、BigBanana 2,323、Novella AI 125。OpenMontage 与 ArcReel 这 5 天的提交里都没有时间线文件导出或可拦截的节奏门禁。

- **10-15(实际发版日)再读**:四个分类的分数全部不变;SkyReels V4 从文生视频带音频榜上消失,其后名次各上移一位(Veo 3.1 第 20 → 19)。星数:OpenMontage 68,278、ViMax 12,659、DramaClaw 6,285、ArcReel 5,502、BigBanana 2,324、Novella AI 125。Vidu Q4 Preview 仍不在图生视频榜上。

**教训**:竞品数字要在**发版当天**读,不是在写文案那天读 —— 这一轮隔了 5 天,榜单版本就变了两次。
