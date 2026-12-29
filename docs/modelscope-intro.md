<!-- 由 scripts/gen-modelscope-intro.mjs 从 README.zh-CN.md 自动生成。请修改中文源文件后重新生成。 -->

<h1 align="center">Wind Comic <sub><sup>v14.33.1</sup></sub></h1>

<p align="center">
  <a href="https://github.com/ChrisChen667788/wind-comic/blob/main/README.md">English</a> · <b>简体中文</b> · <a href="https://modelscope.cn/models/haozi667788/wind-comic">ModelScope</a> · <a href="https://atomgit.com/ChrisChen667788/wind-comic">AtomGit</a>
</p>

<p align="center">
  <b>开源 AI 影视工作台。想改一镜，就只重拍那一镜。</b><br/>
  从剧本拆镜、3D 排戏到配音和字幕合成，在自己的机器上管理项目，自选生成模型。
</p>

<p align="center">
  <a href="#quick-start">本地免费试用</a> · <a href="https://github.com/ChrisChen667788/wind-comic/blob/main/docs/creator-guide.md">五类制作流程</a> · <a href="https://github.com/ChrisChen667788/wind-comic/blob/main/docs/DEPLOYMENT.md">部署与升级</a> · <a href="https://github.com/ChrisChen667788/wind-comic/blob/main/CHANGELOG.md">版本说明</a>
</p>

<p align="center">
  <a href="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/CN.mp4"><img src="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/ZH.jpg" width="100%" alt="《红雨衣》 · 先排戏，再开机。" /></a><br/>
  <b>《红雨衣》 · 先排戏，再开机。</b><br/>
  <a href="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/EN.mp4">60s · English subtitles</a> · <a href="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/CN.mp4">中文配音与字幕</a> · <a href="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/Vertical.mp4">竖版</a> · <a href="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/Red-Coat.mp4">30 秒雨夜短片</a><br/>
  <a href="https://github.com/ChrisChen667788/wind-comic/raw/main/assets/promo/red-coat/CN-1080p.mp4">1080p</a> · <a href="https://github.com/ChrisChen667788/wind-comic/tree/main/assets/promo/red-coat">宣传物料</a><br/>
  <sub>3D 导演台实录 · 雨夜戏由 Seedance 2.5 生成 · MiniMax 与 MOSS 配音。</sub>
</p>

**她一眼就认出了父亲。父亲却举起一张照片，问她见没见过照片里的小女孩。** 点封面看《红雨衣》，再试着给父亲开口前的停顿留一镜。样片单独制作，本地演示使用占位素材。

[v14.33.1](https://github.com/ChrisChen667788/wind-comic/tree/v14.33.1) · `ghcr.io/chrischen667788/wind-comic:14.33.1` <!-- release-tag -->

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

<a id="quick-start"></a>

## 🏁 快速开始

本机准备好 **Docker、Bash 和 OpenSSL**。演练无需付费模型密钥或显卡。运行时设置独立的演示密码，输入不回显。

```bash
(
JWT_SECRET="$(openssl rand -hex 32)" || exit 1
IFS= read -rs -p 'Demo password: ' DEMO_PASSWORD || exit 1
echo
export JWT_SECRET DEMO_PASSWORD
: "${JWT_SECRET:?Missing signing key}" "${DEMO_PASSWORD:?Missing demo password}" && \
docker run -p 127.0.0.1:3100:3100 --rm -v wind-comic-demo:/app/data \
  -e MOCK_ENGINES=1 -e JWT_SECRET -e DEMO_PASSWORD \
  ghcr.io/chrischen667788/wind-comic:latest
)
```

打开 [localhost:3100](http://localhost:3100)，用 `demo@qfmanju.ai` 和刚设置的密码登录。按 Ctrl+C 停止，项目保留在命名卷中。每次运行这段试用命令都会重新生成签名密钥，已有会话会失效。长期使用请按[部署指南](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/DEPLOYMENT.md)保存固定密钥。

### 先试一场戏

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

**换一场室内戏试试。** 在导演台摆好桌椅，看看构图草图里，坐着的人会不会被桌子挡住。换机位时可以复用这些模型。

| 导演台布景与机位 | 同一镜头的构图草图 |
|---|---|
| ![客厅家具与两名角色的相对位置](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v13/03-stage-models.jpg) | ![从摄影机位置看客厅内两名角色](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v13/04-whitebox-layout-sketch.jpg) |

### 在四镜工程里只改一句台词

进入 **我的项目**，先找 **雨夜信号**。没有这个项目时，选一个计数为 **00** 的筛选项，例如 **生成失败**，点击 **导入演示工程《雨夜信号》**。只有列表为空时才显示导入按钮。如果每个筛选项都有项目，可以先做上面的拆镜练习。

打开 **剧本**，点第 03 镜的 **编辑**，把第一句改成「你来了。」再连读第 02、03、04 镜，听听语气有没有变。要试重拍和导出，接着看[创作指南](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/creator-guide.md)。

![《雨夜信号》实机截图，每一镜都能单独编辑对白](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/showcase/four-shots.jpg)

> `MOCK_ENGINES=1` 使用占位分镜、纯色短片和提示音，不代表真实生成质量。正式制作前先[接入服务](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/llm-providers.md)，查看 API 健康状态，去 `/dashboard/usage` 核对预算。切到真实引擎后，生成和重试都可能计费。

## 从一场戏做到一季

| 制作中遇到的问题 | 在 Wind Comic 里怎么做 |
|---|---|
| 父女换了左右位置，会串台词吗？ | [单镜绑定双人站位](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/character-editions.md#双人站位)，交换时服装、台词和声音仍跟着各自角色。出图后再核对模型是否遵循了站位。 |
| 四人同框，只能传两人的参考图怎么办？ | [先看本镜会用谁的图](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/character-editions.md#多人参考顺序)，保留第一人，直接替换第二人。台词和配音不变。 |
| 中间隔了几镜，角色又换了脸或衣服？ | 在监看台[并排看同一角色的两次出场](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/character-editions.md#复核角色漂移)，标出偏差，后续镜头会跳过这张自动参考图。 |
| 删一集，会影响哪些后续镜头？ | 用[跨集引用检查](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/series-continuity.md)试排，先看哪些镜头缺角色、场景或定妆参考，再决定是否改片。 |
| 想做一季，能先看完一集再投入吗？ | [先试制一集](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/series-pilot.md)，审核后再[按预算分批制作](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/series-batch.md)，失败集可单独恢复。预估与服务商账单可能有差异。 |
| 剪辑师接手，需要哪些文件？ | [准备交接 ZIP](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/project-handoff.md)，默认含剧本和素材清单。可勾选媒体，需要保留字幕修订时选 v2。 |

[短剧、漫剧、电影、广告和文旅制作流程](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/creator-guide.md) · [历史界面图鉴](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/SCREENSHOTS-v12.425.md) · [版本总表](https://github.com/ChrisChen667788/wind-comic/blob/main/VERSIONS.md)

## 部署自己的工作台

从源码运行请看 [BUILDING.md](https://github.com/ChrisChen667788/wind-comic/blob/main/BUILDING.md)。已有源码也可在当前终端导出独立的 `JWT_SECRET` 和 `DEMO_PASSWORD`，然后运行 `docker compose -f docker-compose.demo.yml up` 启动 [Compose 演示](https://github.com/ChrisChen667788/wind-comic/blob/main/docker-compose.demo.yml)。

<details>
<summary>NAS 部署、内存实测与登录排障</summary>

### 自托管:NAS / 家用服务器(Docker Compose)

实测可用的单机配置在 [`deploy/`](https://github.com/ChrisChen667788/wind-comic/tree/main/deploy):[`docker-compose.yml`](https://github.com/ChrisChen667788/wind-comic/blob/main/deploy/docker-compose.yml) + [`.env.example`](https://github.com/ChrisChen667788/wind-comic/blob/main/deploy/.env.example)。
完整步骤、群晖说明与排障见 [`docs/DEPLOYMENT.md` →「Docker 与 NAS 自托管」](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/DEPLOYMENT.md#docker-与-nas-自托管)。

在**新目录**操作，先下载两个文件。

```bash
mkdir wind-comic && cd wind-comic && \
curl -fsSLO https://raw.githubusercontent.com/ChrisChen667788/wind-comic/main/deploy/docker-compose.yml && \
curl -fsSL  https://raw.githubusercontent.com/ChrisChen667788/wind-comic/main/deploy/.env.example -o .env.example
```

两份文件都下载成功后运行 `umask 077 && cp -n .env.example .env`。用 `openssl rand -hex 32` 生成随机值，只把输出的字符串填入 `.env` 的 `JWT_SECRET`，另设独立的 `DEMO_PASSWORD`。请勿分享或提交 `.env`。在新目录内运行以下命令。

```bash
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

</details>

<details>
<summary>分镜格式、帧率和竖屏安全区</summary>

| 拉片分析 · 五栏出厂真值 | 分镜规格 · 出厂参数 + 一致性仪表 |
|---|---|
| ![拉片](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v12-425/15-pull-sheet.jpg) | ![分镜规格](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/v12-425/13-storyboard-specs.jpg) |
| 每镜给出叙事要素 / 时间 / 镜头语言 / 影像处理 / 声音五栏,且是**流水线生成时的真实摄影语言,不是 AI 事后看图反推**;可导出 CSV / 剧本册 MD / PDF,也能回灌外部片子做复刻。 | 画幅取项目创建时选定的 `projects.aspect`(整片生成、分镜构图、导演台同一来源),格式条只读显示;成片帧率按格式条设置(24 / 25 / 30fps),EDL / AAF 导出的时间码也用它;片段重拍按该镜原片的真实帧率缝合;色彩空间写进之后出的分镜图提示词(默认「不指定」,不加任何色彩描述);安全框开关项目页的竖屏安全区预览叠层(只影响预览,不进成片)。右侧逐镜一致性打分,低分镜一键跳转重生。 |

</details>

<details>
<summary>存档 · 2026 年 12 月对照表与早期测试里程碑</summary>

这是[当时的产品对照](https://github.com/ChrisChen667788/wind-comic/blob/main/docs/COMPETITIVE-GAP-2026-12.md)。实际接入以部署配置为准。Wind Comic 的可灵接入仍为 V3，表中的 Kling 4.0 只用于外部对比。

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

| 历史节点 | 当时通过 |
|---|---|
| v10 | **2135 单测** |
| v12.80 | **2712 单测** |

</details>

## 🤝 贡献

可以从[新手任务](https://github.com/ChrisChen667788/wind-comic/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)或[本地验证](https://github.com/ChrisChen667788/wind-comic/blob/main/BUILDING.md)开始。反馈和复测可直接在 [中文反馈入口](https://github.com/ChrisChen667788/wind-comic/blob/main/CONTRIBUTING.md) 提交，代码 PR 统一交到 GitHub。详见[维护分工与响应目标](https://github.com/ChrisChen667788/wind-comic/blob/main/MAINTAINERS.md)。

1. **保持各环节的输入输出兼容。** 数据结构见 `types/agents.ts`。
2. **提交前跑完整测试。** Vitest 8689/8689 通过。请为新增的库和服务补上测试。

详见 [`CONTRIBUTING.md`](https://github.com/ChrisChen667788/wind-comic/blob/main/CONTRIBUTING.md) — 仓库贡献指南.

## 许可证与致谢

项目源码采用 [MIT 许可](https://github.com/ChrisChen667788/wind-comic/blob/main/LICENSE)。重新分发前请阅读[随包二进制文件的许可说明](https://github.com/ChrisChen667788/wind-comic/blob/main/README.md#license)和[社区贡献者名单](https://github.com/ChrisChen667788/wind-comic/blob/main/README.md#credits)。
