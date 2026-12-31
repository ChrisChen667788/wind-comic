# 云上邮局 · Cloud Post Office

[看短片 · Watch in 1080p](https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/showcase/cloud-post/cloud-post.mp4) · [GitHub](https://github.com/ChrisChen667788/wind-comic/raw/main/assets/showcase/cloud-post/cloud-post.mp4) · [中文首页](../README.zh-CN.md) · [English](../README.md)

**一封没写地址的信，该寄去哪里？** 山口邮局的阿岚看了一眼围巾。风来了。她把折好的信送出木廊。云海翻动，来取信的是一头鲸。

**Who collects a letter with no address?** Lan feels the wind catch her scarf and lets go of a paper plane. A whale rises from the clouds to meet it.

![阿岚在木廊举起纸飞机 · Lan waits for the wind](../assets/showcase/cloud-post/wind.jpg)

**[看这段飞行在 82 秒有声短片中的位置 · The full story](letter.md)** · 从 51.75 秒开始，注意纸飞机与山脊的相对位置。Watch the plane cross the ridge from 00:51.75.

| 放手 · Launch | 回信 · Delivery |
|---|---|
| ![阿岚放手](../assets/showcase/cloud-post/release.webp) | ![鲸跃出云海](../assets/showcase/cloud-post/reply.webp) |

## 四个节拍 · Four beats

| 预排 / Plan | 动作 | Camera direction |
|---|---|---|
| 0–1.5 s | 起风。红围巾扬起，手里的纸飞机还没动。 | Start close. Let the scarf show the wind before Lan throws. |
| 1.5–3 s | 放手。镜头掠过廊柱，从手指跟到机翼。 | Pan past the post and pick up the wing. |
| 3–6 s | 出山。让白色机翼衬着深色山脊飞行。 | Keep the white plane readable against the dark ridge. |
| 6–10 s | 回信。鲸从云中升起，纸飞机从尾鳍下方飞过。 | Pull back to reveal the difference in scale. |

![Wind Comic 剧本页 · Four beats in the shot list](../assets/showcase/cloud-post/script.jpg)

以上是创作计划。示例工程用了两段视频的实帧来排四格，摄影台上的焦段、运镜是预演设置。视频没有提供真实镜头焦距数据。

The four cards are planning beats illustrated with stills from two generated clips. The lens choices are rehearsal notes. The footage carries no measured lens data.

![Wind Comic 分镜页 · Shot cards](../assets/showcase/cloud-post/board.jpg)

<details>
<summary>第一格的镜头摄影台 · Camera controls for the opening beat</summary>

![第一格的特写和浅景深预设 · Opening close-up and shallow focus](../assets/showcase/cloud-post/camera.jpg)

</details>

## 如何接上下一镜 · Matching the cut

| 放飞 / Launch | 续拍首帧 / Exact input for shot 2 |
|---|---|
| ![放飞](../assets/showcase/cloud-post/launch.jpg) | [![纸飞机飞向山脊](../assets/showcase/cloud-post/flight.jpg)](../assets/showcase/cloud-post/flight.jpg) |

1. **先找动作。** 第一段由文字生成。选在廊柱已经出画、纸飞机轮廓完整时切换。若从手指还遮住机身的画面续拍，第二镜还得处理松手动作。
2. **再锁定画面。** 从第一段截取 [6.00 秒的原帧](../assets/showcase/cloud-post/flight.jpg)作为第二段的首帧。先让飞机继续向右滑行，再让鲸出现。
3. **最后看接缝。** 以 24 fps 计，第一段保留第 0–143 帧，第二段用全部 107 帧。成片 251 帧，约 10.46 秒。注意飞机的红印和飞行方向，检查接缝有没有重复停顿。

At 24 fps, frame 144 of the first clip became the image input for the second. We kept frames 0–143 from the first clip, then all 107 frames of the second. Watch the red mark on the wing around the six-second cut.

![鲸跃出云海 · A whale breaks through the clouds](../assets/showcase/cloud-post/whale.jpg)

## 生成记录 · Production notes

使用 Wind Comic v14.51.0 的视频请求构建逻辑调用 MiniMax H3，文生视频一次，首帧续拍一次。原片为 2560 × 1440，使用 FFmpeg 剪辑并导出 1080p 无声版。图片取自原片或成片。界面实拍使用单独搭建的示例工程。演示模式可练习拆镜，重新生成视频会消耗服务额度。

We used Wind Comic v14.51.0’s request builder for two MiniMax H3 video generations. FFmpeg joined the 2560 × 1440 clips and exported the silent 1080p cut. The screenshots show a separate example project populated with footage stills. Live generation uses provider quota.

<details>
<summary>第一段 · Text to video · 原始提示词</summary>

原创精致手绘动画电影，横银幕，单一流畅长镜头。云海上方的老木邮局，远方青绿陡峭的群山从翻滚的乳白云层升起，山腰有零星橙色屋瓦，清晨金粉般的低角度阳光从右后方穿透薄雾。开场是极有感染力的侧面中近景构图：画面左侧一位二十五岁的东亚女邮差，干练黑色短发，一副黄铜飞行风镜搁在额头，深靛蓝邮差夹克，鲜朱红色长围巾在风中向左飞扬，琥珀眼睛望向右方，脸被暖色轮廓光勾亮。右手平举一架折痕清晰的象牙白纸飞机，机翼只有一个小红圆点。她眼含笑意，利落地向右掷出纸飞机，手松开，白色纸飞机乘风向远处滑翔。摄影机从她身侧顺势平滑右移跟随纸飞机，掠过木栏杆，豁然展开壮丽的金色日出和层层青山云海，纸飞机保持同一造型，逐渐飞向阳光。手绘赛璐璐人物，清透水粉背景，细腻发丝和衣料动态，脸部清晰，丰富空气透视，电影级光影，动势自然连贯。无字幕、无文字、无标志，不切镜头。

</details>

<details>
<summary>第二段 · Image to video · 原始提示词</summary>

延续首帧原有的精致手绘动画电影风格，保持同一片金色朝霞和青绿群山。镜头平稳地跟着这架带小红圆印的白色纸飞机向画面右前方飞远，飞机保持折纸外形，逐渐变小。突然，前方翻涌云海中一头巨大的深靛蓝座头鲸破云而出，白色腹部和长长的胸鳍迎着金色晨光，云雾如瀑布般从鲸身两侧倾泻，细小的金色水滴在逆光中闪烁。摄影机抬升拉远，展现巨鲸优雅飞翔的完整侧影和前景小小的纸飞机，形成震撼的大小对比。清透水粉质感，温暖壮丽，单一连续长镜头，运动流畅，无文字无字幕。

</details>

[查看角色、场景和分镜素材库实拍 · Asset library](../assets/showcase/cloud-post/assets.jpg)
