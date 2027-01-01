# Wind Comic · Launch copy

[Launch plan](launch-plan.md) · [Press kit](../assets/promo/red-coat/README.md) · [Production workflows](creator-guide.md)

## Product brief

> Wind Comic is an open-source workspace for AI video production. Block a scene in 3D, reuse the cast and props, retake individual shots and review dialogue and subtitles on the timeline.

## Launch draft

> The director wants a close-up. Keep the other shots. Try a camera change with the local demo, then decide which shots to generate with a live provider. https://github.com/ChrisChen667788/wind-comic

## Historical campaign drafts

Check the current tag, provider capabilities, prices and media rights before reusing any copy below.

## 🔥 Twitter / X — 280 chars

> 🌬️ Wind Comic v12.263 is live.
>
> ▸ 1 sentence → full short drama
> ▸ 8-agent pipeline (a video model alone is 1)
> ▸ Style Bible locks visual identity
> ▸ Real CJK subtitles
> ▸ Multiplayer timeline (Yjs CRDT)
> ▸ Bring your own LLM
> ▸ MIT · 9515 tests
>
> github.com/ChrisChen667788/wind-comic

---

## 🔥 Product Hunt — Tagline + 1st comment

**Tagline (40 chars max):**
> Open-source 1-line → full short drama AI

**Description:**
> Wind Comic is the first **honest multi-agent AI pipeline** for short-form drama. Instead of one black-box model, 8 specialists pass off with strict contracts: Writer → Director → Style Bible → Character Designer → Storyboard (with Vision audit) → Video → Editor.
>
> What competitors don't have:
> - **Style Bible Frame** — one canonical key-art locks all 6 shots to the same look (vs. a 2-frame rolling chain that drifts)
> - **8-dimension Character DNA** + Vision retry — face match averages 82 vs ~65 elsewhere
> - **Real CJK subtitle burn** with libass + system font (every other tool draws garbled glyphs)
> - **Logic Pro-style multi-track timeline** with real BGM waveform, edge-resize, auto-snap
> - **Real-time multiplayer** via Yjs CRDT — live cursors, presence avatars, Y.Map segment locks
> - **BYO LLM** in 3 env vars — OpenAI / Anthropic / DeepSeek / Qwen / Kimi / OpenRouter / Ollama (local)
>
> MIT licensed. 9515 tests passing. Self-hostable on Node 20+.

---

## 🔥 Hacker News — "Show HN" title

> Show HN: Wind Comic – Open-source multi-agent AI turns one sentence into a finished short drama

**First comment (background):**

> Author here. After watching every "AI video" tool give us 5-second clips when we actually wanted a short film, I built Wind Comic as a multi-agent pipeline.
>
> Key non-obvious technical choices:
>
> 1. **Style Bible Frame as the very first `--sref`** for every subsequent shot. This single trick eliminated ~60% of the "looks like 6 different shows" problem. Most pipelines only carry a rolling 2-frame chain; shot 6 forgets shot 1.
>
> 2. **Character DNA as natural-language anchor.** We run each character's turnaround through a vision-capable LLM to extract structured features (eye shape, jaw angle, hair style, signature outfit), then inject as English text into every shot prompt that contains the character. Combined with cref/sref, this gives the model two redundant anchors.
>
> 3. **Strip dialogue from the video prompt; burn subtitles in post.** Asking any current video model to render Chinese characters produces garbled glyphs. We add aggressive `--no text --no chinese --no captions` negatives and bake subtitles with ffmpeg `subtitles` filter + system CJK font discovery.
>
> 4. **Yjs CRDT for real-time multiplayer.** Standard awareness handles cursors + presence; Y.Map handles segment-edit locks (more durable than awareness — survives 30s network blips without losing the lock).
>
> 5. **Provider-agnostic LLM.** Every LLM call routes through one OpenAI-compatible `chat/completions` endpoint via subprocess (to dodge Next.js Turbopack's fetch quirks). Swap providers by editing 3 env vars. Tested on OpenAI, Anthropic-via-OpenRouter, DeepSeek, Qwen, MiniMax, GLM, Kimi, local Ollama. See `docs/llm-providers.md`.
>
> 8 months, v2.0 → v14.127, 9515 vitest tests, TypeScript strict, MIT. Honestly happy for criticism — `docs/COMPETITIVE-GAP-2026-05.md` is our own self-audit of where we still lose vs Kling/Higgsfield.
>
> github.com/ChrisChen667788/wind-comic

---

## 🔥 Reddit — r/MachineLearning, r/aivideo, r/SideProject

**Title:**
> [P] Open-sourced an 8-agent AI pipeline that turns 1 sentence into a finished short-form drama (9515 tests, MIT)

**Body:**

I'm sharing **Wind Comic** — an open-source alternative to the "one giant model" approach. The core idea: short-form drama needs multiple specialized agents handing off with explicit consistency contracts, not one model trying to do everything.

The 8 agents:
1. **Director** — story plan, character roles, style keywords
2. **Writer** — McKee 3-act + 12 short-drama trope templates, hook-first shot 1
3. **Style Bible** — canonical key-art frame, locks visual identity for all subsequent shots
4. **Character Designer** — turnaround sheets + 8-dim DNA via Vision LLM
5. **Scene Designer** — concept art for each location
6. **Storyboard** — per-shot images with Cameo Vision retry (<75 → regen) and Style Audit (<70 → regen)
7. **Video Producer** — multi-engine race (Minimax / Veo / Kling), best result wins
8. **Editor** — j-cut / l-cut on emotional beats, per-act BGM, ffmpeg subtitle burn

On top of the pipeline: a **multi-track Cinema Timeline** (Logic Pro vibe) with real-time Yjs multiplayer (live cursors, segment locks, presence chips). Plus comments+@mentions, project invites with viewer/commenter/editor roles, single-shot regen with reference image upload.

The LLM is provider-agnostic — `docs/llm-providers.md` documents how to swap between OpenAI / Claude / DeepSeek / Qwen / Kimi / local Ollama by editing 3 env vars.

Tech: Next.js 16 + TypeScript strict + SQLite + Web Audio API + Yjs. 9515 vitest tests passing. MIT.

Honest competitor comparison: README's vs-competitors table is kept current (**verified 2026-12-07**: all four Artificial Analysis boards read live, every vendor fact that changed checked a second time, and every open-source star count pulled from the GitHub API — reading the board directly overturned two research agents on one entry). Text-to-video is still on v2.1 (Kling 3.0 1080p Pro = 1000); image-to-video moved to v2.1. **With audio, Utopai X (no API) and Wan 3.0 tie at 1172 on T2V**, ahead of MiniMax H3 768p (1163); **Seedance 2.5 leads I2V** (1163) just ahead of newcomer **MAGI-2** (1162; Sand AI, native 30s). **Kling 4.0 is now callable** (3–30s per generation, up to 10 keyframes, 9 dialogue languages) and sits at #11 on T2V and #6 on I2V; **Gemini Omni Flash 1.2** (3–15s) is #7 on T2V. Native 30-second single takes are now offered by four models (Seedance 2.5, Wan 3.0, Kling 4.0, MAGI-2) — and our own Kling and Vidu integrations are still a generation behind (`kling-v3`, `viduq3`). **The Sora 2 API shut down on 2026-09-24 as announced**; this project drops it from the model chain automatically. **Open source alone is no longer the differentiator**: OpenMontage (86.1k★, AGPL), Toonflow (23.9k★, MIT), ViMax (13.2k★, MIT) and ArcReel (7.3k★, AGPL) all cover script-to-video. What still holds, stated narrowly: **no product we could find combines a pacing audit that can block as an independent gate + EDL/AAF timeline export + open-source self-hosting for commercial use** (our blocking mode is opt-in via `PACING_GATE=block`; the default only warns).

GitHub: https://github.com/ChrisChen667788/wind-comic

---

## 🔥 LinkedIn — for content marketers + indie filmmakers

> 8 months ago we asked: why does every "AI video" tool give us 5-second clips when we actually need 30-second short dramas with consistent characters?
>
> Today we're open-sourcing the answer.
>
> **Wind Comic** is a multi-agent AI pipeline:
> ▸ 1 sentence → finished short drama (script + characters + storyboard + video + voiceover + BGM + subtitles)
> ▸ Character consistency via cref + sref + 8-dim DNA + Vision retry
> ▸ Style coherence via Style Bible Frame
> ▸ Real CJK subtitles (no more garbled-glyph issues)
> ▸ Logic Pro-style timeline with real-time multiplayer
> ▸ Bring your own LLM (12+ providers supported)
> ▸ MIT licensed, 9515 tests passing
>
> If you're a vertical-drama studio, content marketing team, indie filmmaker, or comic adaptation studio — give it 10 minutes.
>
> github.com/ChrisChen667788/wind-comic
>
> #AIvideo #OpenSource #ContentMarketing #FilmTech #ChineseTech

---

## 🔥 Dev.to / Medium — blog post intro

# How we built an 8-agent AI pipeline that beats single-model generation at short-form drama

> TL;DR: A clip model gives you a few seconds. We give you 30 seconds + character consistency + real Chinese subtitles + a multiplayer timeline editor. Open source. MIT. 9515 tests.

Most "AI video" tools take a prompt and run it through one giant model. The result feels like a tech demo, not a show. Characters change faces between shots. Visual style drifts. Chinese subtitles render as garbled glyphs. No sense of pacing.

We took the opposite approach: 8 specialized agents, each an expert at their role, handing off with strict consistency contracts.

[... blog continues with full pipeline walkthrough ...]

---

## 🔥 HuggingFace Space / Spaces card

> # 🌬️ Wind Comic
>
> Open-source multi-agent AI pipeline that turns one sentence into a finished short-form drama. Built for vertical drama, comic adaptation, content marketing, and indie filmmaking.
>
> **Why it's different**: 8 specialized agents (not one black-box model), Style Bible Frame locks visual identity, 8-dim Character DNA + Vision retry locks faces, real CJK subtitles burned via ffmpeg, multiplayer timeline via Yjs CRDT, bring-your-own LLM (12+ providers).
>
> MIT · Next.js 16 · TypeScript · 9515 tests passing
>
> Source: github.com/ChrisChen667788/wind-comic

---

## 🔥 GitHub repo `about` tag

> One sentence → finished short drama. Multi-agent AI pipeline · cinematic storyboards · real-time collab timeline · BYO LLM · MIT · 9515 tests.

---

## 🔥 GitHub topics

`ai` `agents` `multi-agent` `video-generation` `text-to-video` `pipeline` `next-js` `typescript` `cinema` `storyboard` `yjs` `crdt` `realtime-collaboration` `comic-generation` `short-drama` `chinese-ai` `midjourney` `minimax` `kling` `veo` `llm-agnostic` `byo-llm` `open-source`
