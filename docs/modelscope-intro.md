<!-- 由 scripts/gen-modelscope-intro.mjs 从 README.zh-CN.md 自动生成。请修改中文源文件后重新生成。 -->

<p align="center">
  <img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/banner.jpg" alt="Wind Comic — 一句话变完整短剧" width="100%" />
</p>

<h1 align="center">Wind Comic <sub><sup>v14.51</sup></sub></h1>

<p align="center">
  <b>把一场戏从剧本做到成片，改动一个镜头时保留其他镜头。</b><br/>
  在 3D 导演台排好站位与机位，复用角色和道具，逐镜检查，再导出带配音、字幕的 MP4。
</p>

<p align="center">
  <a href="#quick-start">零密钥试用</a> · <a href="https://github.com/ChrisChen667788/wind-comic/blob/main/docs/creator-guide.md">五类制作流程</a> · <a href="https://github.com/ChrisChen667788/wind-comic/blob/main/docs/DEPLOYMENT.md">部署与升级</a> · <a href="https://github.com/ChrisChen667788/wind-comic/blob/main/CHANGELOG.md">版本说明</a>
</p>

[v14.51.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.51.0) · `ghcr.io/chrischen667788/wind-comic:14.51.0` <!-- release-tag -->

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

大多数 "AI 视频" 工具给你 5 秒短片. **Wind Comic 给你一整部短剧** — 剧本 + 角色 + 多镜分镜 + 配音 + BGM + 嘴型对齐的口播 + 最终 mp4 — 全部从同一句创意开始.

它不试图做"一个超大模型把全干了". 它是一条**诚实的多 Agent 流水线**: 每个角色 (编剧 / 导演 / 角色师 / 分镜师 / 锁脸 / 嘴型 / 剪辑) 都是专家, 用严格的一致性契约逐步交付. 再叠一层**实时多人时间线**, 像 Figma 一样多人改片.

```
   "重生归来的霸总当街拆穿前未婚妻的婚礼骗局"
                       │
                       ▼
   编剧 ▶ 导演 ▶ Style Bible ▶ 角色设计 ▶ 场景设计 ▶
   ▶ 分镜 (vision 审计) ▶ 视频 (多引擎 race) ▶
   ▶ TTS (按角色配音) ▶ 嘴型对齐 (Kling/Sync.so/Hailuo) ▶
   ▶ 剪辑 (j-cut/l-cut + 按幕 BGM + 中文字幕烧入) ▶ final.mp4

   + 实时协作时间线 (Yjs CRDT)
   + 接你自己的 LLM (3 行 .env, 0 改代码)
   + 图像/视频 provider 可换 (内置 12+ 可选)
```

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

## 🆕 v13.35 新增 —— 3D 模型做一次,以后每一镜都能用

**3D 模型素材库** *(v13.35)* —— 道具、场景、角色模型按分类和精细度(白模 / 粗模 / 精模)入库,跨项目复用。上传一个 GLB(Blender、Tripo 等工具都能导出)会自动量尺寸、数面数、画缩略图;同一个文件再传一次直接用原来那件,不重复存。打开导演台时,这一镜的描述里提到「沙发」「书架」,库里已有的就排在最前面 —— 先用有的,没有再去做。

**自带 24 件白模** —— 桌椅、沙发、床、书架、门窗、楼梯、路灯、汽车,以及房间、走廊、街巷、天台四个场景,全部由仓库里的 Blender 脚本拼出来,随 MIT 发布,不用生成也不用上传。

**摆进导演台** —— 拖、转、缩放、垫高都行,角色模型可以替换某个人物的人偶。同一份空间关系用在四处:3D 预览、提示词(`Set pieces: rectangular table at frame center next to 陆沉; sofa right of center in the background`)、体检(「柜子挡住了林晚的脸」)、布局草图。草图画的是模型的真实轮廓和前后遮挡,不再只有人形灰块。

<table>
<tr>
<td width="50%"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v13/03-stage-models.jpg" alt="导演台:房间、方桌、椅子、书架、沙发都来自素材库;下方按这一镜的描述列出库里用得上的模型" width="100%" /></td>
<td width="50%"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v13/04-whitebox-layout-sketch.jpg" alt="同一镜的布局草图:房间、家具的轮廓与人物的前后遮挡" width="100%" /></td>
</tr>
<tr>
<td><sub>五件模型都来自素材库。描述里写了「餐桌、椅子、书架、沙发」,素材库把它们列在最前。</sub></td>
<td><sub>同一镜的布局草图,在服务端画,不调引擎、不花钱。交给真会按草图构图的引擎锁构图。</sub></td>
</tr>
</table>

> **边界**:模型是静止的,人物设了坐、跪等姿态时仍用人偶。场景模型只决定空间关系,不进提示词 —— 环境是什么以剧本的场景描述为准。用了 Draco / Meshopt 压缩或超过 50 万面的模型不收,会说明怎么改。草图送 Seedream / Kontext 锁构图仍未真调确认(见下)。

---

## 🆕 v13.0 新增 —— 设了什么画幅,出来就是什么画幅

v13.0 汇总 **v12.461 – v12.473**(13 个版本,2026-09-30 → 10-09)。这一轮反复撞到同一类病:**看起来能用、实际没有任何代码读的设置**,以及**看起来成功、实际发错了东西的引擎请求**。

**画幅贯通全链** *(v12.464、467、468、470 – 473)* —— v12.467 之前只有整片生成读项目画幅。单镜重生、自愈补拍、片段重拍、4K 重渲、对话式编辑后的重合成、场景图重生、广告包装车间各自默认 16:9 或 9:16,9:16 的项目可能拿回一段横屏片。现在全部经**同一个解析函数**读 `projects.aspect`。出图模板不再写死 `--ar 16:9`(竖屏项目曾同时给 Midjourney 发 `--ar 16:9` 和 `--ar 9:16`);Midjourney 参数统一挪到末尾、每个只出现一次,非 Midjourney 的出图引擎和视频引擎收纯文本。创建页去掉了 2.35:1(我们接入的视频引擎都出不了);广告包装车间的画幅改为可选,默认跟随项目。

**设置终于有读者** *(v12.464、466、469、473)* —— 格式条的**色彩空间**进分镜出图提示词,**安全框**开关驱动 9:16 安全区叠层,画幅改为只读显示项目真实画幅(不再是第二份、没人读的画幅)。极速分镜台删掉了没人读的分辨率 / 帧率 / 超分 / 插帧 / 运动强度(默认写着 8K、4 倍超分、插帧开,全都不生效),选的画幅现在会带到创建页。

**导演台补全** *(v12.462、463、465)* —— 能加人、删人、改名;相机能**俯仰**,「对准人物」一键把抬高的机位压向人物;站位变了布局草图跟着重渲,按旧站位出的分镜标为待重渲。草图只交给真会按它构图的引擎(fal Kontext、Seedream;Midjourney 可选开启),不再送 MiniMax —— 它的参考图只认人像。导演台全流程走查(真 WebGL,CI 里用软件渲染;真 MediaPipe 姿态识别)进了 CI。

<table>
<tr>
<td width="50%"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v13/01-director-stage-3d-tilt.jpg" alt="导演台:机高抬到 2.6 米、点「对准人物」后相机下压 19°,3D 机位视角俯看三名角色" width="100%" /></td>
<td width="50%"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v13/02-director-stage-flat.jpg" alt="同一台相机的平面预览:镜头下压,地平线随之上移" width="100%" /></td>
</tr>
<tr>
<td><sub>机高抬到 2.6 米,再点<b>对准人物</b>:相机下压 19°,导演台把它叫作高角度俯拍。3D 预览、平面预览、提示词里那句话和布局草图用的是同一台相机。</sub></td>
<td><sub>同一台相机的平面预览:镜头朝下,地平线就落在画面上部。v12.465 之前抬高的相机看出去仍是平视,提示词却已经写成俯拍。</sub></td>
</tr>
</table>

**一直悄悄发错的引擎请求** *(v12.461、465、471、472)* —— MiniMax 的 `subject_reference[].image_file` 自 v2.20 起一直传数组,官方要求字符串:**带参考图的 MiniMax 出图每次都被拒(2013),静默退到别的引擎**,是一次真调撞出来的。Vidu 主机默认值有两份、一对一错(错的那份没有读者,请求从未用到它,在有人接上之前就收掉了);发给 Midjourney 的提示词参数重复、落在正文中间;视频引擎收到的提示词里带着 Midjourney 语法。

> **还没真调验证的**:草图送 Seedream / kontext / Midjourney 按各家文档的请求格式实现,但没能真出图确认(10-01、10-06、10-08 三次分别撞上网关额度耗尽 / 没有 Midjourney 渠道 / 上游饱和);`npx tsx scripts/probe-sketch-engines.ts --yes <引擎>` 可重跑,每家扣一张图。fal 未验证(没配 key)。

---

## 🆕 v12.315 – v12.330 新增 —— 要的是「导」,不是反复抽卡

谁都能生成一个片段。这三项让你能**导**它,而且它们本就是一条链:*检视 → 定位 → 只重拍坏的那一段*。

**导演台** *(v12.316–318)* —— 在俯视舞台上摆人、摆机位,得到的空间关系变成模型真能理解的两样东西:一句**精确站位指令**接进提示词(「林晚在画面左侧全景、陆沉中偏右远景」),以及一张**布局草图**走既有的 `[STORYBOARD LOCK]` 通道(只锁构图,画风仍由提示词决定;草图只交给真会按它构图的引擎 —— fal Kontext 与 Seedream,MJ 垫图可选开启;MiniMax 的参考图只认人像,不给它草图。没有这类引擎可用就不加草图锁,退到没拿到草图的引擎时也会把那句锁去掉,而不是假装锁了)。景别与机位角**由几何算出**而不是手填,镜头参数和文字描述不会再各说各话;相机能低头、抬头(v12.465),「对准人物」一键把抬高的机位压向人物 —— 提示词、3D 预览、布局草图说的是同一台相机。构图体检**确定性地**指出谁出画、谁被挡、机位是否穿模 —— **在花钱生成之前**。

**片段重拍** *(v12.315)* —— 八秒的镜头只有两秒不满意?**只重拍那两秒**。其余六秒不重新生成,而是在接入新两秒的同一趟里**只重编码一次**,档位 x264 crf 17(视觉无损区间)。这不是字节拷贝 —— `-c copy` 只能切在关键帧上,而这里的切点必须落在你选的那一帧。整条音轨沿用原片的采样率与声道,接进来的两秒不会变调。该镜时长按构造不变,于是压缩时间轴、配音延迟、字幕起点、EDL record-in **全都不用重算**。每次重拍进 take 历史,可采用也可回退。**v12.459 起端到端可用:**在逐帧检视里框出坏的那一段 → 先预演(不花钱,告诉你要生成多长、补在哪)→ 确认后服务端生成补丁(**首帧取原片在切入点的那一帧**,接缝才连得上)、缝合、校验视频帧数,再记成 take 供预览;第一次采用时会把原片也留成一条 take,回退只要一下。引擎全挂时如实报错,不会把静止图占位片缝进镜头;请求是同步的(引擎出片约 30–120 秒)。

**逐帧检视** *(v12.328–330)* —— 对成片逐帧翻看,框出坏的那一段,把这个区间直接交给片段重拍。抽帧用的是**精确 seek**(`-ss` 放在 `-i` 之后,而不是只到关键帧的快速 seek),每帧标注的时间戳与重拍规划**共用同一套帧吸附** —— 你点的那一帧,就是它会切的那一帧。帧数过多而抽稀时会明说;解码失败的帧如实报出,不静默跳过。

同期还有:字体**自托管**,构建不再依赖外网;两条导演路径终于收到**目标语种**(此前非中文项目会拿到中文剧本,只能靠事后整篇回译补救);进程内限流器给桶表**加了上限与回收**(key 里含用户可填的邮箱 —— 那是可被直接触发的内存耗尽面),且淘汰**绝不释放正在生效的封禁**;经 Yjs 同步的协作评论**逐字段校验 + 白名单**,协作者不能再覆盖他人评论的署名与正文。

---

## 🆕 v12 新能力 — 质量闭环时代

**草图锁分镜** — 每镜先出黑白构图草图,再锁构图渲染成片帧(创作时全片开关 / 镜头工坊逐镜),镜头语言不再被扩散模型抽卡吞掉。

**情绪驱动运镜** — 漏填运镜的镜按叙事拍自动推导(钩子→推近、追逐→手持、揭示→急推、离别→拉远、情绪温度→推/环绕/升镜),连 Ken Burns 降级片都跟随设计方向。

**引擎矩阵,诚实降级** — Veo · MiniMax(海螺)· 可灵(北京官方 API),一行 env 定主力(`VIDEO_ENGINE_ORDER=kling,minimax,veo`),站内素材 base64 首帧通道;失败镜如实标注 animatic,绝不拿静图冒充视频。

**质量闭环** — ffprobe 全维成片体检(画幅/时长/帧率/码率/音轨/降级镜),项目级+系列级两层;降级镜批量补渲(并发 2);整季导出体检闸门;创作页引擎天气条。

**分镜表往返** — CSV / Markdown / 打印级 PDF(含角色表+体检附页)导出,Excel 改完回灌,视觉字段变更的镜一键重渲。

**编剧兜底救回** — 截断/引号损坏的 LLM 剧本走括号栈补全+正文引号转义救回,不再整包丢弃换模板;真实 23KB 事故样本进回归测试。

## 🆕 v6 → v10 新增 —— 从「能跑的 demo」进化成「平台」

> v3 交付了流水线;**v6 做成生产级工作室,v7–v9 夯成平台,v10 闭合口型 / 模板市场 / 成本三条线。** 可复用角色库、提示词 IDE、长篇小说→自动分集 + 真配音、60 套风格画廊、导演级控片台、团队积分预算、行业级剧本诊断(Polish Pro v7.1)、精品化设计(v8.3)、**全量 Postgres 双驱动后端(v9)**、**配音口型交付管线 + 模板市场 + 成本可观测(v10)**,以及实时 API 健康看板 —— 下方每一张都是**运行中产品的真实截图**。

<p align="center">
  <img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v10/landing.jpg" alt="Wind Comic 首页 —— 青枫漫剧 AI 动画 Agent 工作室,8 智能体 · 7 引擎 · 3 一致性守护,循环影院级 hero" width="100%" />
  <br/><sub>v10 首页 —— 循环影院级 hero,8 协作智能体 · 7 视频引擎 · 3 一致性守护。</sub>
</p>

### 🎙️ v10 —— 配音口型交付 · 模板市场 · 成本护栏 *(阶段十六)*

- **🎙️ 配音口型全链** —— 角色音色路由(按名自动 + 手动挑/试听)→ TTS → **viseme 关键帧轨** → 浏览器实测**嘴-声对齐分** → **漂移自动校正** → 可插拔引擎渲染(wav2lip / SadTalker / MuseTalk,自带 `LIPSYNC_API_URL`)**+ 零配置内置 2D 引擎(开箱即用,无需 BYO)** → 写回时间线。**一键全片口型** + Vision **质检自愈回环**(弱镜自动重渲)。
- **🧩 模板市场** —— 把出片好的项目沉淀成可复用模板(画风 + 多参元素 + 节奏 + **音色**),带**预览片**、**★ 评分 & ♥ 收藏**、质量分、**一键起片**(连音色复用)。
- **💴 成本可观测 + 预算护栏** —— 项目级逐阶段成本归因(LLM / 图像 / 视频 / TTS / 口型)+ 省钱提示 + **ok/warn/over 预算护栏**;发布门禁升级为**四维**:画面对剧本 · 一致性 · 口型可对齐 · **实测嘴-声对齐**。

<table>
<tr>
<td width="50%"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v10/create.jpg" /><br/><sub><b>创作工坊</b> —— 一句话起片:画风预设 · 多参元素货架 · 锁角色 · 实时预览 · 金色霓虹题材库</sub></td>
<td width="50%"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v10/templates.jpg" /><br/><sub><b>模板市场</b> —— 预览片 · ★评分 / ♥收藏 · 质量分 · 一键起片(连音色复用)</sub></td>
</tr>
<tr>
<td width="50%"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v10/qc.jpg" /><br/><sub><b>成片质检 + 配音口型</b> —— 四维发布门禁 · 一致性趋势 · viseme 轨(动画嘴 + 实测对齐)· 每镜 Vision 评分</sub></td>
<td width="50%"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v10/cost.jpg" /><br/><sub><b>技术监看 · 成本归因</b> —— 逐阶段花销占比(视频 / 图像 / LLM / TTS / 口型)+ 省钱提示</sub></td>
</tr>
</table>

> 以上每张都是**运行中 v10 产品的真实截图**。设计语言(v8.3 *Taste* 精品化 —— Plus Jakarta Sans + Phosphor、金色机加工卡、spring 动效、AI 金色霓虹题材图标)贯穿每一屏。

| 版本 | 新增能力 |
|---|---|
| **v6.0 · 角色资产中心** | 可复用角色 —— 多视角设定图(正 / 四分之三 / 正侧 / 背)+ 8 字段 DNA 身份锁 + 自动绑定专属音色 + 确定性小传。跨项目复用走 Cameo IP 经济。 |
| **v6.1 · 提示词工作台** | 在提示词里 `@` 引用任意资产、实时补全、把引用展开的编译预览、生成前就绪度评分。 |
| **v6.2 · 长篇智能拆解** | 粘贴整本小说 → 按章节自动分集 → 选叙事模式(对白 / 第一人称 / 旁白)。**v6.2.3** 解说接**真 TTS** + 整季并行编排;**v6.2.4** 音频**落盘** + **字幕 SRT 烧入时间线**。 |
| **v6.3 · 风格模板画廊** | 60 套电影级预设、5 大分类、即时搜索、一键**套用到创作工坊**。 |
| **v6.4 · 导演级控片台** | 全流程抽象成 4 环节(剧本→资产→分镜→成片),自动标记**待更新**、一键**单环节重跑** + 下游影响分析。 |
| **v6.5 · 团队工作区** | 主账号管理积分池、按成员分配额度 + RBAC、**真·多用户邀请**(token 链接)、成员消费按额度扣减。 |
| **v6.6 · Postgres 就绪** | SQLite→Postgres 全量切换路径,**已在本地 Postgres 端到端验证**(schema bootstrap + async repo 往返,迁移幂等)。 |
| **v6.7 · API 健康看板** | 一屏看清每个网关 正常 / **额度用尽** / 配置缺失 / 不可达,带实时余额读数 —— 再不会生成到一半撞上欠费。 |
| **v6.8 · 升级最强模型** | 主 LLM/视频/图像切到顶级模型(`veo3.1-pro` 等),顺带修了视频阶段 `429 上游饱和` 报错(重路由网关)。 |
| **v6.9 · 网关补全** | 补全网关接住 TTS / Midjourney / Kling;`gpt-4o-mini-tts` 真配音;健康看板显示**各网关用量 + 余额**。 |
| **v7 · 平台夯实** | Writer/Director 切 DeepSeek `deepseek-v4-pro` + 任意错误/欠费/超时**通用 MiniMax 兜底**(3 级 LLM 健康看板);分档模型(`deepseek-v4-flash` 提速)治推理 token 不稳;**Polish Studio Pro** 行业级剧本诊断(AIGC 就绪分 / Save-the-Cat 三幕节拍缺口 / 直白台词标记 / 角色身份锚)。 |
| **v8 · AI 控片台 + 精品设计** | 每镜**摄影台**(景别/机位/镜头/运镜/焦点)+ 连贯&seed 锁 + 情绪/节奏曲线 + JSON↔可视**参数联动**,汇成 **11-tab 控片台**;**Taste 精品设计**(Plus Jakarta Sans + Phosphor、金色机加工卡、bento 总览、60 风格缩略图、AI 金色霓虹题材图标)。 |
| **v9 · Postgres 平台 + 变现** | SQLite↔Postgres **双驱动**全量切换(17 核心表/簇迁 async repo,PG 端到端验证 + 事务提交/回滚原子性;默认仍 SQLite,`DB_DRIVER=pg` 可选)· 多平台**分发包**生成 · **真二进制 AAF 导出**(MS-CFB)+ EDL/FCP7 XML(Premiere、达芬奇可导入)· 质量与一致性深化(发布门禁 / 重生回环 / 一致性报告)+ 可灵式**多参 + 一键成片**融合。 |
| **v10 · 配音口型 · 模板市场 · 成本** *(阶段十六)* | **配音口型全链**(角色多音色 + viseme 轨 + 实测嘴-声对齐 + 漂移自校 + 可插拔引擎渲染 + 零配置内置 2D 引擎(开箱即用)写回时间线 + 一键全片 + Vision 质检自愈)· **模板市场**(存→评分/收藏→一键起片连音色,预览片 + 质量分)· **成本可观测 + 预算护栏**,四维发布门禁(画面 · 一致性 · 口型 · 实测对齐)。**2135 单测**双驱动全绿。 |
| **v7.0 · DeepSeek + 全局兜底** | 编剧/导演跑 DeepSeek 最强 **`deepseek-v4-pro`**;每次 LLM 调用在异常/欠费/超时自动**兜底到 MiniMax**;健康看板拆 3 条 LLM 线。 |
| **v13 · 设置有读者、画幅对得上** *(v12.461–v12.473)* | **画幅贯通全链** —— 单镜重生、自愈补拍、片段重拍、4K 重渲、对话编辑重合成、场景图重生、广告包装车间都经同一个解析函数读 `projects.aspect`;出图模板不再写死 `--ar 16:9`,Midjourney 参数挪到末尾且只出现一次,其它引擎收纯文本 · **设置终于有读者** —— 格式条色彩空间进分镜出图、安全框驱动 9:16 叠层,极速分镜台删掉没人读的参数 · **导演台补全** —— 人物管理、相机俯仰 + 对准人物、草图跟站位重渲并标待重渲、草图只交给真会按它构图的引擎、全流程走查进 CI · **MiniMax 参考图修好**(`image_file` 自 v2.20 一直传数组,带参考图的调用每次都被拒) |

### 📂 更多模块 —— 部分已刷新到 v10

> 这些功能现在仍在。**导演台 · 长篇分集 · 控片台 · 团队 · Cinema 时间线 已刷新到 v10**(实测演示数据);**风格画廊 · API 健康 · Polish Pro 审稿 · 角色工坊** 保留 v6–v8 早期截图,因为它们展示了更完整的示例输出(整屏风格网格 / 实时余额 / 完整 Pro 审稿 / 三视图设定稿)。

### 🎬 导演级控片台 —— 整部片就是一个控制室 *(v6.4)*
一眼看清每个环节:哪些就绪、哪些因上游改动变「待更新」,以及一键重跑(自动算出会让哪些下游失效)。
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v10/director-console.png" width="100%" /></p>

### 📖 长篇小说 → 整季,带真配音 *(v6.2)*
粘贴整本小说;按章节标记(或目标字数)自动分集,选叙事模式,可为整季并行生成真解说音轨 + 可烧录字幕。
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v10/story-intake.jpg" width="100%" /></p>

### 🎨 风格画廊 —— 60 套电影质感,一键套用 *(v6.3)*
生成前先锁住统一画风。搜索、按分类筛选,任选预设直接送进创作工坊。
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v6/styles.jpg" width="100%" /></p>

### 🩺 API 健康看板 —— 别再被一个死 key 打断 *(v6.7)*
每个模型 / 网关实时状态:正常 / 额度用尽 / 配置缺失 / 不可达,带真实余额读数和「去充值 / 补配置」建议。Key 永不存储、永不回传。
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v6/health.jpg" width="100%" /></p>

### 🩺 剧本润色 Pro 行业级诊断 *(v7.1)*
贴一段草稿,选 **Pro**:deepseek-v4-pro 不仅润色,还给一份**完整行业体检** —— AIGC 管线就绪度评分(85/100)、风格画像、前 3 秒 Hook 强度、Save the Cat 三幕结构+缺失节拍指认、直抒胸臆/抽象情绪台词标红、按角色给 Cameo/Seedance Identity 锚点(保证每镜人物不漂)。
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v8/polish-pro-audit.jpg" width="100%" /></p>

### 👤 角色工坊 + Cameo IP 三视图 *(v6.0 / v7.x)*
每个角色一张真三视图(正/三分之四/背),配一段结构化「DNA 提示词」—— 脸型、肤色、标志性道具、配色、Silhouette identity、全身 pose 全部锁定 —— 保证全片 6 个镜头同一个人。Cameo IP 经济还能让同一角色在多个项目间复用。
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v8/character-studio.jpg" width="100%" /></p>

### 🎬 完整成片 + 11 tab 控片台 *(v8.0)*
一个项目,11 tab 驾驶舱级控制:导演台 · 剧本 · 角色 · 场景 · 分镜 · 连贯性 · 视频 · 镜头工坊 · Cinema 时间线 · 节奏分析 · 成片质检 · 技术监看 · 参数联动 · 评论协作 · 完整播放。成片直接在工作区里播,带 90/100 质检徽章,一键 `mp4` / 平台导出。
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v10/final-film.jpg" width="100%" /></p>

### 👥 团队工作区 *(v6.5)*  ·  🎞️ 时间线 + 解说轨 *(v6.2.4)*
<table>
<tr>
<td width="50%"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v10/team.jpg" /><br/><sub>积分池 + 按成员分配额度,RBAC,真邀请链接。</sub></td>
<td width="50%"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v10/cinema-timeline.png" /><br/><sub>多轨时间线;解说音频 + 字幕已烧入。</sub></td>
</tr>
</table>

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

## 🚀 亮点功能 · 同类竞品不具备的能力

### 1. **多 Agent 流水线, 不是黑盒大模型**
导演规划故事 → 编剧按 McKee 写对白 → Style Bible 帧锁住整片视觉 → 角色师抽 8 维 **DNA 签名** → 分镜师渲染同时跑 Vision 审计 (<70 分自动重生) → 视频制片多引擎竞速 (Minimax / Veo / Kling) → 剪辑师按情绪节奏 j/l-cut + 烧入中文字幕.

### 2. **视觉一致性的秘密武器 — Style Bible Frame** (v2.20)
我们从 Director 的 plan 渲染**一张 canonical "key art" 帧**, 然后作为后续所有分镜的首个 `--sref` 注入. 效果: 6 镜画风像同一部剧, 不是 6 次 Midjourney 抽卡. (大多数竞品只有 2 帧滚动链, 第 6 镜根本不知道第 1 镜长啥样.)

### 3. **9:16 默认 + 12 个短剧 trope 模板** (v2.20 P0.2)
Writer prompt 检测短剧 / 漫剧类型 → 切竖屏画布 + 注入经典钩子 (重生回到 N 年前 · 当街掌掴 + 秘密身份 · 系统提示音突响 等). McKee 三幕仍打底; trope 是表层.

### 4. **真正能用的中文字幕** (v2.22)
彻底解决 "AI 视频里的中文字幕变鬼画符" 问题: **从视频 prompt 里剥掉对白文字** (让模型不要尝试画字) + 加狠的负向 prompt (`--no text --no chinese --no captions`) + 后期用 ffmpeg `subtitles` filter 烧真字幕, 字体自动找系统 CJK (PingFang / Noto Sans CJK).

### 5. **锁脸三件套 = cref + sref + 8 维 DNA + Cameo Vision Retry** (v2.21 P1.2)
不止参考图 hack: 每个角色的三视图过一次 Vision LLM 抽结构化特征 (眼型 / 下颌 / 发型 / 标志服饰 等), 作为自然语言锚点注入每个出场镜头 prompt. 加上 cameo-vision-retry: 某镜角色匹配度 <75 自动重生, cw 拉高重画.

### 6. **Logic Pro 风格多轨道时间线 + 实时协作** (v3.1.1–v3.1.3)
- 3 轨道: 分镜 / BGM / 字幕
- **真 BGM 波形**用 Web Audio API decode (不是程序生成的假波形)
- **拖拽改时间 + 双边沿拉伸**改时长
- **自动吸附邻居** (0.4s 阈值) + 硬碰撞防重叠
- **实时多人协作**: Yjs awareness 画出对方光标, 头像下方显示对方在哪个 tab, Y.Map 锁防止两人编辑同段
- **项目邀请**支持只读 / 可评论 / 可编辑 三档权限

### 7. **真正能用的 Lipsync**
Kling lip-sync API 做口播口型, 自动 fallback 到 Sync.so / Hailuo. 流水线从 prompt 里剥掉对白让模型只画唇形 *运动*, 然后后期把唇形对齐到 TTS 音频.

### 8. **节奏 / 反转 / Cliffhanger 审计** (v2.21 P1.1)
编剧完成后, 每镜按中文冲突词字典打分 0-10 + 检测情绪极性反转 + 检测 cliffhanger 关键词. 竖屏短剧 <2 次反转或第 1 镜冲突 <5 → 节奏 tab 弹警告 + 给改进建议.

### 9. **接你自己的 LLM** (v3.1.3)
所有文本 LLM 调用 (导演 / 编剧 / vision / 审计) 走一个 OpenAI 兼容 `chat/completions` 端点. 想换 DeepSeek / OpenAI / Claude (via OpenRouter) / 通义 / 本地 Ollama? **改 3 行 `.env` 完事, 0 改代码**. 完整矩阵见 [`docs/llm-providers.md`](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/llm-providers.md).

### 10. **8786 个单测全过, TypeScript 严格模式, 没有"敬请期待"**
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

### 📸 v12.425 资产真机截图(2026-09-06 实拍)

> 全部由 `node scripts/capture-v12-425.mjs` 在本机真实数据上抓取。脚本带**空壳检测**与**近重复检测**:
> 页面没渲染出来、或「点了 tab 但视图没换」的图会被自动删掉并如实汇报 ——
> 截图是拿来对外展示的,**同一张冒充两张比缺一张更糟**。
>
> **📚 完整 18 张 + 每张的实现逻辑与工作流架构说明:[docs/SCREENSHOTS-v12.425.md](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/SCREENSHOTS-v12.425.md)**
> (单独成文是为了不让首页替访客扛下载量 —— README 引用媒体有 12MB 预算门禁。)
> **v12.426 补记**:上面「我的项目」那张(`docs/screenshots/v12/01-my-projects-manage.jpg`)已重拍。
> 旧图里卡片大半是渐变占位 —— 不是没作品,是**封面被冻结成了一次失败的快照**:流水线末尾抄一份第 1 镜的
> `imageUrl` 就再不重算,于是出图全挂时的 mock 兜底图被永久写死(30 个项目里 12 个如此,其中 3 个明明各有
> 11~12 张真分镜还活着)。现改为**读时解析**,并清掉了 21 个夹具/无素材项目(下架,可一键恢复)。


| 角色转身图 · v12.425 修的就是这里 | 导演台 · 全链路控片 |
|---|---|
| ![角色转身图](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v12-425/08-character-sheets.jpg) | ![导演台](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v12-425/10-director-console.jpg) |
| 立绘原生 896×1152 竖构图,修前被塞进 355×200 横框 + `object-cover`,**裁掉 56%**,必须点全屏才看得到完整图。现在框比例跟素材走、填充改 `object-contain`。 | 四个环节各自可寻址:剧本 / 角色·场景 / 分镜 / 成片,任一环单独「编辑」或「重跑」,并预告重跑的下游影响。 |

| 拉片分析 · 五栏出厂真值 | 分镜规格 · 出厂参数 + 一致性仪表 |
|---|---|
| ![拉片](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v12-425/15-pull-sheet.jpg) | ![分镜规格](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v12-425/13-storyboard-specs.jpg) |
| 每镜给出叙事要素 / 时间 / 镜头语言 / 影像处理 / 声音五栏,且是**流水线生成时的真实摄影语言,不是 AI 事后看图反推**;可导出 CSV / 剧本册 MD / PDF,也能回灌外部片子做复刻。 | 画幅取项目创建时选定的 `projects.aspect`(整片生成、分镜构图、导演台同一来源),格式条只读显示;成片帧率按格式条设置(24 / 25 / 30fps),EDL / AAF 导出的时间码也用它;片段重拍按该镜原片的真实帧率缝合;色彩空间写进之后出的分镜图提示词(默认「不指定」,不加任何色彩描述);安全框开关项目页的竖屏安全区预览叠层(只影响预览,不进成片)。右侧逐镜一致性打分,低分镜一键跳转重生。 |

> ⚠️ **撤回一条旧结论**:v12.416 那轮在这里写过「点项目页 tab 与滚 body 都不换视图」。**那条是错的。**
> 真因是标签栏在折叠线以下,坐标点击打空;先 `scrollIntoView` 再 `el.click()` 就能切换,本轮 12 张靠它拍成。
> v12.416 那组截图已由本轮更全的一组取代。

**实测性能**(本机 dev server,`curl` 首字节):落地页 TTFB **46ms**;
控制台各页(项目 / 素材 / 引擎健康 / 用量)TTFB **22–38ms**。
测试:**5294 全绿 · 0 失败**;preflight **10/10**;CI 五 job 全绿。


下面是 **v3 基础流水线** 的实拍(v6 工作室新界面见上方 [v6 新增](#-v6-新增--从能跑的-demo-进化成能用的工作室) 一节)。每张图都是 `node scripts/capture-screenshots.mjs` / `node scripts/capture-v6.mjs` 自动捕获的实跑界面, 不是 mockup.

### 创作总览
99 项目 + 4 案例 + 最近创作 feed + 系统状态 (当前引擎 / 模型版本).
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/screenshot-dashboard-v3.1.3.jpg" width="100%" /></p>

### 素材库
跨项目复用: 角色 / 场景 / 视频 / 音乐 / 字幕 / 模板 — 本 demo 项目里 1467 个素材.
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/screenshot-assets-v3.1.3.jpg" width="100%" /></p>

### 我的项目
所有短片 + 自动生成的电影感封面 + 状态徽章 + 质量 donut.
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/screenshot-projects-v3.1.3.jpg" width="100%" /></p>

### 创作工坊 —— 多 Agent 实时编排画布
整条管线就是一张 Agent 流图:编剧 / 角色设计师 / 场景设计师 / 分镜师 / 视频生成 / 剪辑师 节点连线,每个节点带进度流,旁边一条 Chat 侧栏实时显示每个 Agent 的发言。
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v8/creation-canvas.jpg" width="100%" /></p>

### 项目剧本 + 镜头节拍
剧本 tab:每镜带时长、情绪标签(警觉 / 凝重 / 惊恐 / 暴风的沉着 / 镇定的专注…)和一行**节拍注**(从表面到深层警觉 / 从无知到悉知威胁 / 从警戒到遭受袭击…),节奏一眼看清。
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v8/script-shotlist.jpg" width="100%" /></p>

### 🆕 Cinema 时间线 (v3.1.1–v3.1.3 — 多轨道 + 协作)
3 轨布局 (SHOTS / BGM / SUBTITLE), 拖拽改时间, 双击字幕改文字, 拖边沿改时长, **真 BGM 波形** (Web Audio decode), 实时其他用户光标 + 名字标, 段锁标识.
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/screenshot-cinema-timeline-v3.1.3.jpg" width="100%" /></p>

### 🆕 节奏分析 (v2.21 P1.4)
KPI 卡: 平均冲突分 / 反转数 / 通过状态. 每镜柱状图 + 反转 arrow + 极性 icon. 色码 绿 (≥7) / 琥珀 (4-6) / 红 (<4). 下方: actionable warnings + suggestions.
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/screenshot-pacing-v3.1.3.jpg" width="100%" /></p>

### 🆕 评论 + @ 提及 (v3.0 P0.1)
项目级 + 每镜独立的嵌套评论, @ 自动补全, 通知 bell. 每镜可折叠.
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/screenshot-comments-v3.1.3.jpg" width="100%" /></p>

### 🆕 镜头工坊 (v2.16 P1.4 + v2.23 P0.2)
每镜独立的"改 prompt 重生" (用户改 prompt + 上传参考图重生) + "4K 重渲" (Kling Master 4K, plan-gate).
<p align="center"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/screenshot-workshop-v3.1.3.jpg" width="100%" /></p>

---

## 🔀 网关路由策略 (v6.8 / v6.9)

每个模型调用都是 provider 可插拔(优先级链 + 自动 fallback)。当前默认把**主网关**与**补全网关**分开,MiniMax 永远兜底:

| 能力 | 主(最强) | 补全 | 兜底(不变) |
|---|---|---|---|
| **LLM**(编剧 / 导演 / 质检) | `claude-sonnet-4-6` | — | MiniMax |
| **视频** | `veo3.1-pro`(Veo 3.1 Pro) | Kling | **MiniMax Hailuo** |
| **图像** | `flux.1-kontext-pro`(`IMAGE_MODEL`,可换成 `flux-2-pro` 等) | Midjourney(`mj_imagine`) | **MiniMax image-01** |
| **配音 TTS** | MiniMax T2A(`speech-2.8-hd`) | — | — |
| **音乐 BGM** | ElevenLabs Music(`ELEVENLABS_API_KEY`) | 自托管 ACE-Step / YuE(`MUSIC_SELFHOST_URL`) | MiniMax music-2.6(新账号已停服)|

- **为什么分开**:主网关跑最新顶级模型;补全网关补上缺的能力(TTS / MJ / Kling),并在主网关额度耗尽时接住。
- **v6.8** — 主 LLM/视频/图像切到已充值网关 + 最强模型,顺带修了旧网关视频阶段的 `429 上游饱和` 报错。
- **v6.9** — 新增独立 TTS provider(`lib/tts-providers/vectorengine-tts.ts`),配音不再依赖各家 group-id 配置;Midjourney 接成图像兜底;[API 健康看板](#-v6-新增--从能跑的-demo-进化成能用的工作室)显示**各网关用量 + 余额**。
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
2. **测试是底线.** Vitest 8786/8786 必须保持绿. 新加 lib/service 必须配测试.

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
