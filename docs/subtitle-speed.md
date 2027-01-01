# 字幕读速检查

在时间线展开「字幕读速检查」，选择字幕语言，按实际交付要求修改每秒字数上限。默认从简体中文开始。列表会随着字幕文字和持续时间的改动重新计算。点击「定位第几段」可聚焦对应字幕，查看该段的起点和建议的最短显示时间。检查不改写字幕，不保存项目，也不会调用模型。

读速按每段显示文字的计数除以持续秒数计算。大于上限时列为超速，建议时长向上取到毫秒。时间无效的项目单独列出。只检查当前时间线上未静音、有文字的字幕段，包含旁白字幕。视频画面中已经烧录但不在轨道里的字幕无法检查。

参考值取自 Netflix 的普通成人字幕指南。可逐一查看[简体中文每秒 9 字](https://partnerhelp.netflixstudios.com/hc/en-us/articles/215986007-Chinese-Simplified-Timed-Text-Style-Guide)、[日语每秒 4 字](https://partnerhelp.netflixstudios.com/hc/en-us/articles/215767517-Japanese-Timed-Text-Style-Guide)、[韩语每秒 12 字](https://partnerhelp.netflixstudios.com/hc/en-us/articles/216001127-Korean-Timed-Text-Style-Guide)、[俄语每秒 17 字](https://partnerhelp.netflixstudios.com/hc/en-us/articles/215346638-Russian-Timed-Text-Style-Guide)和[美式英语每秒 20 字](https://partnerhelp.netflixstudios.com/hc/en-us/articles/217350977-English-USA-Timed-Text-Style-Guide)。自定档从 17 开始。儿童内容、无障碍字幕或其他平台请按委托方规格修改。

本工具按[读速计数说明](https://partnerhelp.netflixstudios.com/hc/en-us/articles/115001352212-How-is-reading-speed-measured-Do-punctuation-and-spaces-count)做近似估算。计入标点和空格，忽略换行。浏览器按字素簇计数，避免把韩文组合字符或带重音的字母拆开。中日韩档将可打印 ASCII 与半角片假名单字符计为半字，其余按一字计。该算法用于剪辑时的初筛。是否合格须以发行平台实际验收为准。
