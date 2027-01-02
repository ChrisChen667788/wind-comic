# 在安装前核对插件

在「设置 → 插件兼容检查」选择种类，只打开与代码配套的声明文件。例如模块叫 `paper.mjs`，声明文件就叫 `paper.mjs.wind.json`。浏览器只读取 8 KiB 以内的 JSON，不执行插件、不联网、不登记账号，不需要填密钥。声明格式兼容仅代表通过静态检查。

下面是虚构的图像插件声明，价格仅用于说明单位。

```json
{
  "id": "paper",
  "version": 1,
  "kind": "image",
  "inputs": ["prompt", "references"],
  "output": "imageUrl",
  "permissions": ["network", "providerCredential", "sendMedia"],
  "price": { "currency": "CNY", "unit": "image", "amount": 0.04 },
  "tests": ["contract", "offline"]
}
```

| 种类 | 必要输入 | 可选能力 | 输出 | 单价单位 |
| --- | --- | --- | --- | --- |
| image | prompt | references | imageUrl | image |
| video | prompt | firstFrame、lastFrame、subjects | videoUrl | second |
| tts | text、voice | emotion | audioUrl | 1000chars |
| lipsync | image、audio | video | videoUrl | second |

- 插件 ID 为小写字母开头的 1 至 64 个小写字母、数字、下划线或短横线，必须与实际注册一致。每份声明对应一个模块和一个提供商。输入表示能力类别，实际参数名以对应接口为准。
- `network` 表示联网，`providerCredential` 表示使用服务凭据，`sendMedia` 表示传输媒体，`localCompute` 表示本机计算。联网且接收媒体的插件必须声明传输媒体。权限为作者声明，无法隔离或限制执行中的代码。只在管理员可写的可信目录中安装已审查的代码。
- 币种为 CNY 或 USD。按表中单位填写 0 至 1000000 的非负单价。测试类别至少包含接口测试 contract，可另列 offline、integration 和 paid。单价和测试均为作者自报，不做余额、真实扣费或模型质量保证。
- 服务端在导入目录模块之前检查配套声明。声明不兼容、无法读取、超过限制或使用符号链接时跳过该模块。模块执行完毕后再检查提供商的能力、标识、接口及重复注册。加载出错或注册与声明不符时不加入自动兜底。接口可用性检查抛错时跳过该提供商。
- 图像目录使用 .js、.mjs、.cjs。视频和配音在支持 TypeScript 的运行环境下也可使用 .ts。可默认导出一个符合接口的对象，或在模块初始化时同步注册。不要依赖延迟注册。口型同步仍使用静态注册，设置页只检查其声明。
- 老模块没有配套声明时沿用受信任目录加载方式，无法事先核实价格、权限与测试，仍会检查实际注册对象。请勿通过删除错误声明来解决兼容问题。目录内的插件不能覆盖已有同名提供商。变更后重启对应进程，已载入的实例不会被磁盘文件自动替换。回退时将模块和声明一起移出目录并重启，恢复上一份可信版本。

[切换与回退](plugin-chain-cutover.md) · [视频接口](video-providers.md) · [配音接口](tts-providers.md)
