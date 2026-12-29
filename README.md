<h1 align="center">Wind Comic <sub><sup>v14.33.1</sup></sub></h1>

<p align="center">
  <b>English</b> · <a href="README.zh-CN.md">简体中文</a> · <a href="https://modelscope.cn/models/haozi667788/wind-comic">ModelScope</a> · <a href="https://atomgit.com/ChrisChen667788/wind-comic">AtomGit</a>
</p>

<p align="center">
  <b>A self-hosted AI film studio for directors who want to change one shot and keep the rest.</b><br/>
  Turn dialogue into a shot list, rehearse in 3D and cut a subtitled film. Bring your own models.
</p>

<p align="center">
  <a href="#quick-start">Try locally for free</a> · <a href="docs/creator-guide.md">Five production workflows</a> · <a href="docs/DEPLOYMENT.md">Deploy &amp; upgrade</a> · <a href="CHANGELOG.md">Release notes</a>
</p>

<p align="center">
  <a href="https://github.com/ChrisChen667788/wind-comic/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT License" /></a>
  <a href="https://github.com/ChrisChen667788/wind-comic/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/ChrisChen667788/wind-comic/ci.yml?branch=main&label=CI&logo=github" alt="CI" /></a>
  <a href="https://github.com/ChrisChen667788/wind-comic/stargazers"><img src="https://img.shields.io/github/stars/ChrisChen667788/wind-comic?style=social" alt="GitHub stars" /></a>
  <img src="https://img.shields.io/badge/Tests-8689%2F8689-2ea44f"  alt="8689 tests passing" />
</p>

<p align="center">
  <a href="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/EN.mp4"><img src="assets/promo/red-coat/EN.jpg" width="100%" alt="The Red Coat · Rehearse before you roll." /></a><br/>
  <b>The Red Coat · Rehearse before you roll.</b><br/>
  <a href="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/EN.mp4">60s · English subtitles</a> · <a href="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/CN.mp4">中文配音与字幕</a> · <a href="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/Vertical.mp4">Vertical</a> · <a href="https://modelscope.cn/models/haozi667788/wind-comic/resolve/master/assets/promo/red-coat/Red-Coat.mp4">30s short</a><br/>
  <a href="https://github.com/ChrisChen667788/wind-comic/raw/main/assets/promo/red-coat/EN-1080p.mp4">1080p</a> · <a href="https://github.com/ChrisChen667788/wind-comic/tree/main/assets/promo/red-coat">Press kit</a><br/>
  <sub>Mandarin audio. Recorded in Wind Comic’s 3D director’s view, with a short film generated using Seedance 2.5 and voices by MiniMax and MOSS.</sub>
</p>

**She knows him at once. He holds up a photo of a little girl and asks if she’s seen her.** Watch *The Red Coat* above, then try staging the pause before his question. The film was produced separately. The local demo uses placeholders.

[v14.33.1](https://github.com/ChrisChen667788/wind-comic/tree/v14.33.1) · `ghcr.io/chrischen667788/wind-comic:14.33.1` <!-- release-tag -->

<!-- sponsor-slot:start -->
## 💎 Sponsors · 赞助商

<table>
  <tr>
    <td width="190" align="center">
      <a href="https://metaso.cn/minimax-h3/?s=wind-comic" target="_blank" rel="noopener"><img src="assets/sponsors/metaso.png" width="163" alt="秘塔科技 MetaSota"></a>
    </td>
    <td>
      <strong>视频生成 API｜秘塔科技</strong><br/>
      【MiniMax H3】视频生成1分钱一秒，我们准备了8000张GPU支撑服务：<br/>
      <strong>768P 低至0.01元/秒，1080P 低至0.016元/秒。</strong><br/>
      支持直出30秒视频、API 兼容 OpenAI 协议、ComfyUI，比本地部署还便宜。<br/>
      <strong>【HappyWan】限时折扣：5.8折！</strong><br/><br/>
      🎁 通过 <a href="https://metaso.cn/minimax-h3/?s=wind-comic" target="_blank" rel="noopener noreferrer">wind-comic专属链接注册</a>，即可领取赠送额度及专属优惠。<br/><br/>
      <sub><strong>Video generation API by MetaSota (秘塔科技).</strong> We’ve dedicated 8,000 GPUs to MiniMax H3. Generate videos from ¥0.01 per second at 768P or ¥0.016 per second at 1080P. Create 30-second videos in one go with an OpenAI-compatible API and ComfyUI support for less than running the model locally. <strong>Get 42% off HappyWan for a limited time!</strong> 🎁 Sign up through the <a href="https://metaso.cn/minimax-h3/?s=wind-comic" target="_blank" rel="noopener noreferrer">wind-comic link</a> for bonus credits and a partner discount.</sub>
    </td>
  </tr>
</table>

---

<!-- sponsor-slot:end -->

<a id="quick-start"></a>

## 🏁 Quick start

Use **Docker, Bash and OpenSSL** on a local machine. No provider keys or GPU are needed for this rehearsal. Choose a unique password when prompted.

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

Open [localhost:3100](http://localhost:3100) and sign in as `demo@qfmanju.ai` with that password. This disposable trial creates a new signing key on each run. Stop it with Ctrl+C. The named volume keeps your projects. Use the [deployment guide](docs/DEPLOYMENT.md) to keep a stable secret for ongoing work.

### Try a scene before you render

Open **创作工坊** (Create), paste these four lines and choose **只拆分镜** (split into shots). Expand **核对逐镜文本** to check the result. This Chinese example uses the same input as the screenshot.

```text
场景：雨夜，末班车站
女儿：爸，是我。
△ 父亲从外衣口袋里取出一张旧照片，举到她眼前。
父亲：请问，你见过这个小姑娘吗？
```

Expect **3 shots, 2 spoken lines, 15 seconds** at five seconds per shot. The daughter speaks first. Her father takes out the photograph in a silent beat, then asks his question.

<p align="center"><img src="assets/showcase/script-review.jpg" alt="Shot breakdown in the Chinese UI. The silent action separates the two speakers." width="720" /></p>

### Keep both actors in frame

On the [3D stage](docs/stage-models.md), keep the actors on their marks. At **50 mm**, the daughter slips out of frame. At **35 mm**, both faces fit. Check the framing before paying to generate footage.

<p align="center"><img src="assets/showcase/lens-EN.gif" width="840" alt="The Red Coat rehearsal. The same positions at 50 mm and 35 mm." /></p>

**Another setup, from above and through the lens.** Place the table and chairs once. In the layout sketch, check whether the seated actor is visible past the table.

| Stage and camera | Layout sketch |
|---|---|
| ![Stage with furniture and two actors](assets/v13/03-stage-models.jpg) | ![The same room from the camera position](assets/v13/04-whitebox-layout-sketch.jpg) |

### Edit one line in a four-shot project

Open **我的项目** (My projects) and look for **雨夜信号**. If it is missing, select a filter with **00** results such as **生成失败**, then click **导入演示工程《雨夜信号》**. The import button appears only on an empty results page. If every filter has projects, use the script exercise above.

The interface labels below match the Chinese UI. In **剧本** (Script), open **编辑** on shot 03. Try a shorter line, then check that shots 02 and 04 still make sense. See the [creator guide](docs/creator-guide.md) for a retake and export walkthrough.

![Night Signal demo with editable dialogue on all four shots](assets/showcase/four-shots.jpg)

> The trial uses `MOCK_ENGINES=1` with placeholder images, solid-color clips and tones. To make a film with live models, configure [your providers](docs/llm-providers.md), check API health and set a budget in `/dashboard/usage` before switching modes. Generation and retries can cost money.

## When one scene becomes a series

| Decision | In Wind Comic |
|---|---|
| Can the characters trade sides? | [Bind left and right by shot](docs/character-editions.md#双人站位). Swapping positions keeps outfits, lines and voices with their owners. Check the rendered frame for drift. |
| Four actors, two reference slots? | [Preview who gets a slot](docs/character-editions.md#多人参考顺序) before generating. Keep the lead and swap the second reference without changing the dialogue or voices. |
| Did the costume change between shots? | [Compare the same character’s appearances](docs/character-editions.md#复核角色漂移) and flag a face or costume mismatch. Future shots skip the flagged image as an automatic reference. |
| Will a cut break continuity? | [Try skipping or moving an episode](docs/series-continuity.md). Jump to the affected shots and review missing references before changing the edit. |
| Should we render the whole season? | [Review a pilot](docs/series-pilot.md), then [cap a batch and recover failed episodes](docs/series-batch.md). Estimates can differ from provider bills. |
| What goes to the next editor? | [Prepare a handoff ZIP](docs/project-handoff.md). Start with the script and inventory. Opt into media and choose v2 to carry subtitle revisions. |

[Five workflows from short drama to travel films](docs/creator-guide.md) · [Visual tour](docs/SCREENSHOTS-v12.425.md) · [Version history](VERSIONS.md)

## Set up your own studio

For a source checkout, follow [BUILDING.md](BUILDING.md). To try the [demo Compose file](docker-compose.demo.yml), export private `JWT_SECRET` and `DEMO_PASSWORD` values in your shell, then run `docker compose -f docker-compose.demo.yml up`.

<details>
<summary>Docker Compose on a NAS, measured memory use and login troubleshooting</summary>

### Self-host on a NAS / home server (Docker Compose)

A single-host configuration lives in [`deploy/`](https://github.com/ChrisChen667788/wind-comic/tree/main/deploy): [`docker-compose.yml`](deploy/docker-compose.yml) + [`.env.example`](deploy/.env.example).
Full walkthrough, Synology notes and troubleshooting: [`docs/DEPLOYMENT.md` → Docker 与 NAS 自托管](docs/DEPLOYMENT.md#docker-与-nas-自托管).

Use a **new directory**. Download both files before editing.

```bash
mkdir wind-comic && cd wind-comic && \
curl -fsSLO https://raw.githubusercontent.com/ChrisChen667788/wind-comic/main/deploy/docker-compose.yml && \
curl -fsSL  https://raw.githubusercontent.com/ChrisChen667788/wind-comic/main/deploy/.env.example -o .env.example
```

After both downloads succeed, run `umask 077 && cp -n .env.example .env`. Generate a private value with `openssl rand -hex 32`. Paste only its output into `JWT_SECRET` in `.env` and set a separate `DEMO_PASSWORD`. Keep `.env` private. Run the following from the new directory.

```bash
mkdir -p data && sudo chown -R 1001:1001 data   # the container runs as uid/gid 1001
docker compose up -d
curl http://localhost:3100/api/health           # {"ok":true,"checks":{"db":"ok","auth":"ok"}}
```

**Hardware (measured on the v13.6 image)**

| | |
|---|---|
| Architecture | `linux/amd64` or `linux/arm64` — **no 32-bit ARM**. No GPU needed (all generation is via APIs; ffmpeg runs on CPU). |
| CPU | 2 cores work; more cores only make the final compose faster (6-shot 30 s film at 720p: ~16 s on 2 cores, ~10 s on 4). |
| Memory | Idle **70–120 MB**. Composing a 6-shot, 30 s film (xfade + CJK subtitles + loudness normalisation) peaks at **≈ 0.95 GB at 720p** and **≈ 1.75 GB at 1080×1920** for the whole container. Below that the compose is OOM-killed (768 MB killed 720p; 1 GB killed vertical 1080p). Measured floor: 1 GB / 2 GB — **give the container ≥ 1.5 GB for 720p, ≥ 2.5 GB for vertical 1080p**. |
| Disk | Image **~830 MB** download, **~3 GB** unpacked; plus room for assets and films under `data/` (10 GB+ is comfortable). |

**Home page loads but you can't log in?** From v13.11 the login page says what is misconfigured and how to fix it (the API returns 503 with the `reason` below; before that it was a bare 500). `docker logs wind-comic` has the matching line:

| Login page says (`reason`) | Log line | Cause | Fix |
|---|---|---|---|
| 服务端数据库打不开 — database can't be opened (`db_unavailable`) | `[db] 数据库打不开(SQLITE_CANTOPEN: unable to open database file)` | `data/` is owned by your NAS user (Synology: `1026:100`), the container runs as `1001:1001` | `sudo chown -R 1001:1001 data`, or use a named volume instead of `./data`; then restart the container |
| 服务端没配置 JWT_SECRET — not set (`jwt_secret_missing`) | `[auth] JWT_SECRET 未设置` | `JWT_SECRET` not set | set it (`openssl rand -hex 32`) and recreate the container |
| 服务端没配置 JWT_SECRET — public placeholder (`jwt_secret_weak`) | `[auth] JWT_SECRET 是公开占位/弱默认值` | `JWT_SECRET` is a placeholder copied from an example | same — generate a real one |
| 服务端连不上数据库(PostgreSQL)— can't reach Postgres (`db_unreachable`, only with `DB_DRIVER=pg`, since v13.12) | `[db] PostgreSQL 连不上或没配好(ECONNREFUSED)` (or `28P01` wrong password, `3D000` no such database, `database_url_missing`, …) | `DATABASE_URL` wrong or unset, Postgres not running or not reachable from the container (`localhost` inside a container is the container itself), wrong user / password / database name | fix `DATABASE_URL` or start Postgres; recreate the container if you changed env vars |

The container health check probes `/api/health` (since v13.6; DB read/write + JWT key, same reason codes as above), so all of these show up as **unhealthy** instead of a green container that cannot log anyone in. With `PIPELINE_QUEUE=1` an unopenable database no longer takes the whole site down (before v13.11 even the home page returned 500).

**First login & first creation**: the first account is `demo@qfmanju.ai` with your `DEMO_PASSWORD` (set it later and restart — the password is rotated to match). Sign-up needs an invite code unless you set `BETA_INVITE_REQUIRED=false` (only on a network you trust). New accounts are on the free tier with a **¥5 monthly budget**, which blocks a full real-engine film (pre-checked at ¥11.6–18.8 for the default 8 shots, depending on the video engine) — raise **「月预算 ¥」** at `/dashboard/usage` (saved when the field loses focus).
**Other devices on your LAN** can open plain `http://<NAS-IP>:3100` directly — since v13.5 the session cookie only carries `Secure` when the request is HTTPS (`COOKIE_SECURE=auto`, the default). Plain HTTP sends the session token unencrypted, so keep that to a network you trust; **from the Internet, put it behind HTTPS** (Caddy / Traefik / nginx with `X-Forwarded-Proto`). Details: [`docs/DEPLOYMENT.md` → 会话 Cookie 与 HTTPS](docs/DEPLOYMENT.md#12-会话-cookie-与-https).

</details>

<details>
<summary>Storyboard format, frame rate and safe area in the Chinese UI</summary>

| 拉片分析 · 五栏出厂真值 | 分镜规格 · 出厂参数 + 一致性仪表 |
|---|---|
| ![拉片](assets/v12-425/15-pull-sheet.jpg) | ![分镜规格](assets/v12-425/13-storyboard-specs.jpg) |
| 每镜给出叙事要素 / 时间 / 镜头语言 / 影像处理 / 声音五栏,且是**流水线生成时的真实摄影语言,不是 AI 事后看图反推**;可导出 CSV / 剧本册 MD / PDF,也能回灌外部片子做复刻。 | 画幅取项目创建时选定的 `projects.aspect`(整片生成、分镜构图、导演台同一来源),格式条只读显示;成片帧率按格式条设置(24 / 25 / 30fps),EDL / AAF 导出的时间码也用它;片段重拍按该镜原片的真实帧率缝合;色彩空间写进之后出的分镜图提示词(默认「不指定」,不加任何色彩描述);安全框开关项目页的竖屏安全区预览叠层(只影响预览,不进成片)。右侧逐镜一致性打分,低分镜一键跳转重生。 |

</details>

<details>
<summary>Archive · December 2026 comparison and earlier test milestones</summary>

This is a [dated comparison](docs/COMPETITIVE-GAP-2026-12.md) of products. It does not describe your configured providers. Wind Comic uses Kling V3. The Kling 4.0 column concerns the external model only.

| Capability | Veo 3.1 | Kling 4.0 | Seedance 2.5 | Gemini Omni Flash 1.2 | MiniMax H3 | ViMax (open-source) | **Wind Comic** |
|---|---|---|---|---|---|---|---|
| Multi-shot story from one prompt | ⚠️ | ✅ multi-shot, up to 10 keyframes, 30s single take | ✅ multi-shot native, 30s single take | ⚠️ single clips of 3–15s; multi-shot storytelling is not its strength | ⚠️ (4~15s single take) | ✅ multi-agent script→video | **✅ 8-agent script→edit pipeline** |
| Character consistency across shots | ✅ | ✅ | ✅ up to 50 reference inputs | ✅ 多模态统一 | ✅ reference-to-video | ✅ character extractor agent | **✅ cref + sref + 8-dim DNA + vision retry** |
| Style coherence locked | ✅ | ✅ | ✅ | ✅ | ⚠️ | ⚠️ | **✅ Style Bible Frame** |
| Native dialogue + SFX audio | ✅ | ✅ 9-language dialogue + lip-sync, stereo | ✅ | ✅ 4 模态原生一体 | ✅ 原生立体声 | ❌ 无配音模块 | **✅ per-character TTS + lip-sync** |
| Real CJK subtitles (burned-in) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ libass + open-license CJK font burn** |
| Vertical drama tropes | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ 12 templates + 9:16 default** |
| Real-time multiplayer timeline | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ Yjs CRDT + Y.Map locks + cursors** |
| Self-hostable | ❌ | ❌ | ❌ | ❌ | ⚠️ 权重开放(排除美/欧/英/韩) | ✅ runs locally (generation steps call hosted APIs, as ours do) | **✅ Next.js + SQLite/Postgres** |
| BYO LLM (OpenAI / Claude / DeepSeek / local) | ❌ | ❌ | ❌ | ❌(它自己就是模型) | ❌ | ⚠️ 需改代码 | **✅ 12+ providers via .env** |
| Open source | ❌ | ❌ | ❌ | ❌ | ⚠️ 权重部分开放 | ✅ MIT | **✅ MIT** |
| Per-shot regenerate with custom prompt | ⚠️ | ✅ | ✅ region edit (timestamp + marked area, 2.5) | ✅ multi-turn conversational editing | ⚠️ reference-guided regeneration; no instruction-editing endpoint in the official API docs | ✅ video-edit 端点 | **✅ + reference image upload** |
| Pacing / conflict audit | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ v2 (v12.275): shot score + reversal detection **plus** conflict-curve shape (escalating / flat / front-loaded / no-climax), drag-segment localisation to exact shot ranges, opening-density check, and duration-rhythm analysis — every finding names the shots to fix** · optional hard gate `PACING_GATE=block` (v12.455; default only warns) |
| Editable timeline export (EDL / FCP7 XML) | ❌ | ❌ | ⚠️ Dreamina can push assets into CapCut, not a timeline | ❌ | ❌ | ❌ | **✅ EDL (CMX 3600) + FCP7 XML (Premiere / DaVinci) + built-in multi-track timeline** |
| Smart editing (beat-snap + emotion pacing + one-instruction style) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ beat-snap · emotion pacing · emphasis · transition aesthetics · "fast & hype/slow & lyrical" in one line (BYO LLM)** |
| First+last frame lock (image_tail cut-to-cut coherence) | ✅ | ✅ | ✅ | ⚠️ supported, 3–10s only | ✅ (I2V) | ❌ | **✅ Kling FLF wired into main pipeline, per-shot tail-frame picker** |
| Multi-character face cast library (post-build editable) | ❌ | ✅ up to 7 subject elements per generation | ✅ 角色管理 | ⚠️ | ⚠️ | ❌ | **✅ 3-slot cast + cross-shot subject_reference injection** |
| One-click localization (script + re-voice) | ❌ | ⚠️ dub only | ❌ | ❌ | ❌ | ❌ | **✅ 8-lang translate → apply → re-TTS, honest degradation** |
| Royalty-free AI BGM per story | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ ElevenLabs Music → self-hosted ACE-Step / YuE → MiniMax fallback chain (v12.410; needs one of them configured — MiniMax music-2.6 is closed to new accounts)** |
| Per-shot auditable decision log (engine/cost/consistency) | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ decision log + cost drill-down + quality score** |
| Emotion-aware TTS (mapped to native enum) | ⚠️ | ⚠️ | ⚠️ | ❌ | ⚠️ | ❌ | **✅ CN emotion → MiniMax speech-2.8-hd enum, live A/B verified** |
| Lip-sync wired into pipeline (auto per dialogue shot) | ✅ | ✅ | ⚠️ | ⚠️ | ✅ 原生 | ❌ | **⚠️ Kling lip-sync — zh/en only (needs public video URL + audio ≥2s); ja/ko/ru degrade to none; honest skip on non-face** |
| Full-app i18n (zh/en/ja/ko/ru, all UI) | ⚠️ | ⚠️ | ⚠️ | ⚠️ | ❌(是模型不是 app) | ❌ | **✅ 5-language core UI, ~400 keys (component-level string cleanup ongoing)** |

| Historical baseline | At the time |
|---|---|
| v10 | **2135 tests** green |
| v12.80 | **2712 tests** green |

</details>

## 🤝 Contributing

Choose a [first task](https://github.com/ChrisChen667788/wind-comic/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22), [report a problem](https://github.com/ChrisChen667788/wind-comic/issues/new/choose) or [run the local checks](BUILDING.md). See [who maintains the project](MAINTAINERS.md).

1. **Preserve the agent contracts** in `types/agents.ts`.
2. **Run the full suite.** Vitest 8689/8689 passing. Include tests for new libraries and services.

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for the repo's contribution guide.

<a id="license"></a>

## Source license

Wind Comic source code is available under the [MIT License](LICENSE).

<details>
<summary>Redistributing FFmpeg and other bundled binaries</summary>

### ⚠️ Redistribution notice — bundled binaries are not all MIT

**Wind Comic's own source is MIT.** But four npm dependencies ship pre-built binaries under copyleft licenses. This does **not** affect the MIT status of this repository, and it does not affect you if you simply run or fork the source. It **does** matter the moment you redistribute a bundle that embeds those binaries (a Docker image, a desktop build, a hosted appliance you hand to a customer):

| Dependency | License | What you must do when redistributing a bundle |
|---|---|---|
| `ffmpeg-static` | **GPL-3.0-or-later** (the macOS arm64 build we checked, 6.0, is also compiled with `--enable-nonfree`, which makes it not redistributable at all) | **Strongest constraint.** Ship the GPL-3 text and a written offer for the corresponding FFmpeg source — or leave the binary out: point `FFMPEG_PATH` / `FFPROBE_PATH` at an ffmpeg you obtained separately and delete `node_modules/ffmpeg-static/ffmpeg` and `node_modules/ffprobe-static/bin` before you bundle; the app runs without them. Setting the variables alone does **not** take the files out of your bundle. (Before v13.8 the code never read `FFMPEG_PATH`, so this route did not exist.) |
| `ffprobe-static` | package metadata says MIT; **the binaries it ships are GPL-3.0-or-later FFmpeg builds** (`--enable-gpl --enable-version3`), for macOS, Linux and Windows all in one package | Same as `ffmpeg-static`. `license-check` reads `license` fields, so it cannot see this one — it is listed here by hand. |
| `lightningcss` (+ platform binaries) | MPL-2.0 | File-level weak copyleft. Unmodified use/redistribution carries no extra duty; only if you modify its MPL-licensed files must you publish those files. |
| `@img/sharp-libvips-*` | LGPL-3.0-or-later | Dynamic linking does not infect your code. On redistribution you must let end users replace/relink the library and point them to its source. |

**The official Docker image** (v13.8+) ships neither bundled binary: they are deleted at build time and the build fails if they come back. It runs Alpine's `ffmpeg` package through `FFMPEG_PATH=/usr/bin/ffmpeg` / `FFPROBE_PATH=/usr/bin/ffprobe` — and that package is copyleft too (checked 2026-11-03 on a freshly built image: Alpine's ffmpeg 8.0.1 declares `GPL-2.0-or-later AND LGPL-2.1-or-later` and is built with `--enable-gpl --enable-version3`), so redistributing the image means redistributing it; its source is published in Alpine's aports. Leaving the npm binaries out avoids shipping *them*, not FFmpeg's licence.

CI enforces this: [`scripts/license-check.mjs`](scripts/license-check.mjs) scans the **production** dependency tree every run and **fails the build** if a copyleft dependency appears that is not registered in the table above — so a new GPL dependency can never slip in unnoticed. It reads each package's declared licence, so a package that declares MIT but carries GPL binaries (`ffprobe-static`) passes it; such cases are listed above by hand.

</details>

<a id="credits"></a>

## 🙏 Acknowledgements

Wind Comic stands on a lot of excellent open-source work:

- **App & UI** — [Next.js](https://nextjs.org) (App Router + Turbopack) · [React 19](https://react.dev) · [Tailwind CSS v4](https://tailwindcss.com) · [Radix UI](https://www.radix-ui.com) · [Phosphor Icons](https://phosphoricons.com) + [Lucide](https://lucide.dev) · [Framer Motion](https://www.framer.com/motion/) · [React Flow](https://reactflow.dev) for the agent-workflow DAG
- **Realtime & data** — [Yjs](https://github.com/yjs/yjs) + [y-websocket](https://github.com/yjs/y-websocket) for **CRDT** real-time collaboration · [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) + [node-postgres](https://node-postgres.com) for the dual-driver persistence layer
- **Media & export** — [FFmpeg](https://ffmpeg.org) via [fluent-ffmpeg](https://github.com/fluent-ffmpeg/node-fluent-ffmpeg) (CJK subtitle burn / audio mux) · pro NLE interchange through CMX3600 **EDL** · FCP7 **XML** · **AAF** (a from-scratch MS-CFB Compound File Binary writer, no third-party lib)
- **Methods & algorithms** — Robert McKee story structure + Save-the-Cat 3-act beat analysis · **CRDT** (conflict-free replicated data types) for collaborative editing · `cref` / `sref` + 8-dimension character **DNA** for cross-shot identity consistency
- **Tooling** — [TypeScript](https://www.typescriptlang.org) (strict) · [Vitest](https://vitest.dev) · [Stripe](https://stripe.com) — and every creator whose real-world feedback shaped the pipeline.

### Community contributors

Features that exist because someone outside the team took the time to file a good report:

- **[@flobo3](https://github.com/flobo3)** — [#11](https://github.com/ChrisChen667788/wind-comic/issues/11): proposed **GPT Image** (`gpt-image-1`) and **Nano Banana** (Gemini Image) as first-class image providers, including the endpoints, the env-var naming, the "reuse the already-configured `OPENAI_API_KEY` to lower the barrier" idea, and the observation that Nano Banana's native i2i fits the existing character-consistency contract. Shipped in v12.247–v12.247 essentially as designed.
- **[@MikhailNikolaev44](https://github.com/MikhailNikolaev44)** — [#2](https://github.com/ChrisChen667788/wind-comic/issues/2): reported that selected characters were being ignored on shot regeneration, which uncovered **three** separate bugs in the reference-image path (v12.132–v12.134), plus the script-language selector request.
- **[@JSap0914](https://github.com/JSap0914)** — [#1](https://github.com/ChrisChen667788/wind-comic/pull/1): fixed broken README links.

Found something? Issues and PRs are genuinely read — several of the pipeline's sharpest fixes started as an outside bug report.

## ⭐ Star History

If Wind Comic saved you time, a star helps other creators find it.

<a href="https://github.com/ChrisChen667788/wind-comic/stargazers">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/star-history-dark.svg" />
    <img alt="Star history of ChrisChen667788/wind-comic" src="assets/star-history-light.svg" width="800" />
  </picture>
</a>

<sub>Self-collected — GitHub [restricted the stargazers API](https://github.blog/changelog/2026-06-30-upcoming-access-restrictions-to-public-api-endpoints-and-ui-views) to repo admins and collaborators on 2026-06-30, which broke every third-party star-history service. This chart is generated by [`scripts/gen-star-history.mjs`](scripts/gen-star-history.mjs) from this repo's own token and committed daily, so it depends on no outside service. Raw series: [`assets/star-history.json`](assets/star-history.json).</sub>
