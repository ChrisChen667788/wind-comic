# 从一场戏开始 · Start with a scene

[中文试用](../README.zh-CN.md#quick-start) · [Quick start](../README.md#quick-start) · [部署](DEPLOYMENT.md) · [版本说明](../CHANGELOG.md) · [反馈](https://github.com/ChrisChen667788/wind-comic/issues/new/choose)

## 第一次打开

1. 按试用说明启动本地演示实例，保管自己的登录密码。进入「我的项目」，已导入时直接打开《雨夜信号》。尚未导入时，选一个计数为 00 的筛选项（如「生成失败」），在空列表点击「导入演示工程《雨夜信号》」。若每项都有项目，先按[拆镜示例](../README.zh-CN.md#先试一场戏)练习。演示素材用于练习工作流，不能用来评价模型画质。
2. 打开一个镜头，记下景别和人物站位。在导演台移动人物，调整焦距，查看构图草图，保存并重新打开。草图应保留调整后的相对位置。
3. 在素材库查找道具。先放入自带模型，再决定是否需要导入 GLB 或付费生成。[模型限制与复用](stage-models.md)
4. 保留一份原始成片。只重拍一个镜头，比较前后两镜的人物朝向、声音衔接和字幕位置，再导出测试版本。
5. 正式制作前检查健康页、用量页和个人预算。确认要调用的模型、账户和价格。遇到超时先查原任务，确定未受理后再决定是否重发。

**First run.** Start the local demo, import the example from Projects, adjust one camera, save, and reopen. Compare the shots on either side of a single retake. Review the result with the sound on and off. Demo media are placeholders. Live engines can charge for generation even if a later download fails.

## 有原稿时保留对白

在「创意 / 剧本」下方选择如何处理原稿。默认「创意起步」仍可自动识别长剧本。「允许改写」让导演和编剧按原稿调整情节、场景和对白。需要逐字核对时，选择下列一种方式。

- **保留全文**　普通文字按旁白拆镜，同时锁定场景、动作、对白和说话人。
- **只拆分镜**　每行对白需要说明说话人。锁定对白、说话人和顺序，可在审稿时调整动作。

例如，下面的稿件将生成三个镜头，其中两段有对白。

```text
场景：夜班车站
小雨：还能赶上吗？
△ 列车进站
阿南：来得及。
```

场景标题不单独占镜。动作另起一行加 △，其余非空行各占一镜。点「核对逐镜文本」查看解析结果。锁定稿沿用开机的 10 字门槛，每次最多 32,000 字。含待脱敏内容、会在配音时被清理的括号指示或需调整的广告措辞时，先修改原稿。锁定稿不自动补广告结尾，请把必要文案写进原稿。创作简报无法覆盖锁定台词。

**Station example (English)**

Choose **保留全文** (Preserve full text) to keep the scene, action and dialogue fixed and treat plain prose as narration. Choose **只拆分镜** (Split into shots only) to keep each speaker’s words in order while allowing action edits during review. Label each spoken line with its speaker in this mode.

Click **核对逐镜文本** to check the three shots before generation. The heading `场景：夜班车站` sets the location for all three. It takes no shot of its own.

1. 小雨 asks, “Can we still make it?”
2. The train pulls in. The `△` line gets a silent shot of its own.
3. 阿南 replies, “We have time.”

锁定稿跳过创意扩写、导演和编剧改写，也不额外比选草稿。分镜图、视频与配音仍按配置处理。页面和队列根据实际拆出的镜数及每镜时长估价，最终以服务方账单为准。续跑或审稿时若对白与输入不一致，会在后续制作前显示原文行号和差异类型。锁定保护的是本次创作的剧本文本，不能保证语音合成的读音、时长或画面字幕效果，也不限制成片后的手工编辑。

## 在创作页填写简报

在「创意 / 剧本」下方展开「创作简报」，按需选择短剧、漫剧、电影、广告或文旅宣传。输入受众、投放渠道、成片目标秒数、必须保留的信息，再补充当前类型的拍摄要求。选「不附简报」可沿用原来的创作流程。

例如制作 30 秒的城市文旅片，先填「古城南门，秋季实景」，再限定「只有旧城墙使用历史复原，复原段标注示意」。在「核对本次提交」里看一遍。来回切换制作类型时，公共字段沿用，各类型的专属字段单独暂存。复用同一页面做其他客户的项目时，请先清空全部简报并检查剧本。

- 成片目标时长给编剧规划节奏，单镜时长单独选择。最终片长和画面仍需人工确认。
- 试拍会发送类型、必须保留的信息和当前类型的专属要求。比稿和正式创作会使用全部已填的当前简报。正文单独用于语言识别和剧本解析，简报不取代正文。
- 编辑简报不会调用生成引擎。草稿只保留到离开或刷新页面。提交后，内容可能保存在任务、试拍历史或生成结果中，并交给已配置的模型。请勿填写密钥、联系方式或未获授权的客户资料。

**Creative brief.** Choose a workflow below the story editor. Keep shared audience, channel, runtime and must-have notes when switching workflows. Only the active workflow's details are submitted. A test shot omits audience, channel and total runtime. Check the summary before submitting and clear all briefs between clients. Refreshing discards the unsent draft.

## 选一条最接近交付要求的流程

这些是建议的操作与人工验收方法。每行最后一项都需要创作者判断。

| 制作场景 | 先试什么 | 如何验收 |
|---|---|---|
| 真人短剧 · Short drama | 选双人对白，先做一组正反打。记录服饰、眼神方向和谁在说话。 | 连放三镜，人物视线相对，换镜时上一句的尾音完整。 |
| 漫剧 · Motion comic | 在角色库固定人物参考，给关键道具命名。用同一人物试远景、近景和侧脸。 | 核对发色、配饰、手持物和画面文字，单独重做偏差镜头。 |
| 电影 · Film | 用白模排景，导出一份粗剪。对照现场素材检查轴线、焦距意图、运动和切点。 | 逐镜检查空间连续性，再检查整段的声画同步和总时长。 |
| 营销广告 · Campaign | 使用有授权的产品实拍图，按[广告制作手册](ad-factory-playbook.md)先定一个卖点，再做两种开头。 | 分别检查包装、商标、字幕及行动指令。客户确认产品细节后再批量输出。 |
| 文旅宣传 · Tourism | 建立实景参考和地点清单，标明拍摄日期。历史复原、想象段落和实拍分开审阅。 | 当地审核人核对地名、读音、季节、路线、史料来源和展示授权。 |

## 交付检查

| 现象 | 先做哪一步 |
|---|---|
| 登录失败 | 查 [部署与登录](DEPLOYMENT.md)，记录响应状态与当前镜像标签，保留数据卷。 |
| 模型未启动 | 看健康页和任务记录，核对当前模式及输入限制。执行真实探测前阅读费用提示。 |
| 成片下载失败 | 在任务列表核对原任务，检查存储与预算记录。保留已完成的素材。 |
| 竖版文字贴边 | 对照目标播放器实际遮挡范围，复查首尾帧、最长字幕及双行字幕。 |
| 反馈问题 | 只提交最小虚构示例、版本和脱敏错误。涉及安全或隐私请按[安全说明](../SECURITY.md)处理。 |

项目按 [Git 标签](https://github.com/ChrisChen667788/wind-comic/tags)定位代码，另有 [ModelScope](https://modelscope.cn/models/haozi667788/wind-comic) 和 [AtomGit](https://atomgit.com/ChrisChen667788/wind-comic) 镜像。镜像到达时间可能不同，安装前核对包版本与对应版本说明。

## 重画之前核对这一镜的参考图

在镜头工坊打开「改 prompt 重生」。选择角色、画风、上传参考图和草图后，查看生成前的参考图数量。修改选项会重新核对，核对本身不会生成图片。每次重画先选最多三张不同的角色图。一个地址既是上传图又是角色图时，统计里会出现两种用途，去重总数只算一次。

- 本机文件转成内嵌图片后计入可用数量。外链按地址统计，服务端不会为核对去请求外部素材。过期、需要登录或被供应商拒收的链接仍可能失效。
- 构图草图单独计算。只有支持草图的内置引擎会把它并入构图参考。回退时可能少带参考图，甚至只使用文字。核对结果只说明提交前能准备哪些内容，不能证明供应商已经接收或保证角色一致。
- 缺图时先去补图，或取消使用角色参考。若当前插件只能按文字生成，核对区会提醒你先调整选择。重生前若本机图像内容、外链地址、草图、角色权重或候选插件顺序改变，即便数量相同也会暂停，等你再次确认。相同外链地址下的内容变化无法离线识别。

In the shot workshop, review the reference counts before redrawing. The review prepares local images and counts remote links without fetching them. It lists missing and omitted images, keeps layout sketches separate, and requires another click if a local image, link, sketch, character weight or candidate plugin order changes. Edits behind unchanged remote URLs cannot be detected offline. Final delivery depends on the engine used.

## 在分镜页核对对白

在项目的「分镜」中，用「小图总览」检查画面节奏，「对白详览」显示完整对白和画面描述，「逐镜评审」放大单列画面并补充动作与情绪。点击卡片或用键盘聚焦卡片内的操作，会选中这个镜头。「上一镜」和「下一镜」按实际存在的镜头切换，缺号时会跳过。旧分镜缺少有效镜号时仍能预览，不能从这张卡片修改机位。新分镜载入时保留当前选择，已删除的镜头恢复后也不会抢回焦点。

切换布局会尽量让当前镜头停留在原来的屏幕位置。已将它滚出画面时，以第一个可见镜头为准。接近页面首尾时位置受滚动范围限制。缺少对应剧本和明确没有对白会分别提示。布局只影响本次查看，不改剧本，也不会发起重绘。

## 比较同一镜的候选帧

在「镜头工坊」打开「九宫格选帧」。生成后，点击缩略图或用方向键移动选框。比较不改变首帧。画幅、参考图数量和费用按当前批次显示，调整下一批选项不会改变上一批的记录。金额按请求张数和预算单价估算，包含未成功的请求，不能代替实际账单。

按「采用选中帧」更新本镜首帧。新批次会记录开始生成时的分镜状态。若其他窗口已经改了这一镜，采用会停止，请刷新核对。旧批次只能检查采用操作期间的变动。在当前窗口关闭前，可以点「撤回采用」恢复原分镜。若另一个窗口已换图或修改了该分镜，撤回会停止，请刷新核对。撤回不退还生成费用。未收到完整批次时，已显示的图片只供查看，重新生成前请先核对供应商任务记录。

## 查看分镜与视频的参考来源

在「对白详览」或「逐镜评审」中展开「参考来源」。按时间查看本镜的分镜和视频记录。角色库与角色设计可能共用同一张图，同一条记录会标出两种用途。上一镜尾帧会标注镜号，分镜参考单独列出。记录反映制作时准备的参考，实际传递和采纳取决于生成接口及其数量限制。

编号由项目和当时的图片地址生成，便于替换前后核对。同一文件换地址会得到不同编号。记录不保存地址或图片副本。若原图仍能匹配项目中的本地素材，可点开查看。同一来源对应多份不同的本地文件时，系统提示核对版本，避免打开错误的图片。外部图片过期、素材被清理或跨项目迁移后，原图可能无法打开。没有记录的旧素材不推测来源。

### 只改动作，保留角色设定

在项目的「剧本」页找到目标镜头，点「编辑」。左栏写本镜动作，右栏按出场人物列出剧本中的固定外形和已匹配的锁定参考图标记。窄屏上下排列。没有明确出场人物时不会推测主角。简繁体等写法对应多条同名记录时，先核对角色和锁定图。分集造型和换装仍由相应设置决定。

保存只更新主稿中实际改过的文字，不改出场名单、外形、参考图和其他镜头。旧分镜、视频及逐拍动作不会自动重做。若改过原稿中的动作，会显示原稿复核提示。多人同时修改时，较晚提交的旧版本会被拦截，先复制改动再刷新。只有可编辑的主稿提供入口，翻译稿和备份保持原样。
