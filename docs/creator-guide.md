# 从一场戏开始 · Start with a scene

[中文试用](../README.zh-CN.md#quick-start) · [Quick start](../README.md#quick-start) · [部署](DEPLOYMENT.md) · [版本说明](../CHANGELOG.md) · [反馈](https://github.com/ChrisChen667788/wind-comic/issues/new/choose)

## 第一次打开

1. 按试用说明启动本地演示实例，保管自己的登录密码。进入「我的项目」，导入《雨夜信号》。演示素材用于练习工作流，不能用来评价模型画质。
2. 打开一个镜头，记下景别和人物站位。在导演台移动人物，调整焦距，查看构图草图，保存并重新打开。草图应保留调整后的相对位置。
3. 在素材库查找道具。先放入自带模型，再决定是否需要导入 GLB 或付费生成。[模型限制与复用](stage-models.md)
4. 保留一份原始成片。只重拍一个镜头，比较前后两镜的人物朝向、声音衔接和字幕位置，再导出测试版本。
5. 正式制作前检查健康页、用量页和个人预算。确认要调用的模型、账户和价格。遇到超时先查原任务，确定未受理后再决定是否重发。

**First run.** Start the local demo, import the example from Projects, adjust one camera, save, and reopen. Compare the shots on either side of a single retake. Review the result with the sound on and off. Demo media are placeholders. Live engines can charge for generation even if a later download fails.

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
