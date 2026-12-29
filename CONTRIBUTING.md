# Contributing to Wind Comic

## 第一次贡献 · First contribution

在 [AtomGit 提交中文反馈](https://atomgit.com/ChrisChen667788/wind-comic/issues) 或 [GitHub 报告问题](https://github.com/ChrisChen667788/wind-comic/issues/new/choose)，任选一处。请写明版本、运行环境、最短复现步骤、预期和实际结果。去掉密钥、账号、私有素材和签名链接。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。

1. Pick a [good first issue](https://github.com/ChrisChen667788/wind-comic/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) or [help wanted task](https://github.com/ChrisChen667788/wind-comic/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22). Comment with your proposed check before starting.
2. Use a disposable project and [the sample scene](docs/creator-guide.md). A clear reproduction or a retest on a different device is useful even without a patch.
3. Open one PR against GitHub `main`. Link the original report, including the full AtomGit URL when applicable. Describe changes to saved assets, database compatibility and provider charges. Leave version allocation to the [release command](docs/RELEASING.md).

[Maintainers and response goals](MAINTAINERS.md) · [Build instructions](BUILDING.md) · [Diagnostics API](docs/openapi.yaml)

## Quick start

Use Node.js 22 and Git LFS. These checks do not need provider keys.

```sh
git clone https://github.com/ChrisChen667788/wind-comic.git
cd wind-comic
npm ci
npm test -- tests/creator-guide.test.ts tests/community-health.test.ts
npm run typecheck
```

## Project structure

```
app/                    Next.js 16 App Router pages + API routes
components/             React components (most are colocated by feature)
services/               Long-running pipelines (orchestrator, video, MJ, Minimax, Veo, TTS)
lib/                    Pure utilities (consistency-policy, character-traits, polish-prompts, ...)
tests/                  Vitest unit + integration tests
scripts/                One-shot dev/maintenance scripts
docs/                   User-facing docs and benchmarks
```

The single most important file is [`services/hybrid-orchestrator.ts`](services/hybrid-orchestrator.ts) — the LLM-driven pipeline that routes script → storyboards → image gen → video gen → composition.

## Pull request checklist

- [ ] Branch from `main`, with a descriptive name (`feat/cameo-bible-persistence`, `fix/ttspipeline-empty-text`)
- [ ] Tests pass: `npm test`
- [ ] Typecheck clean: `npm run typecheck` (0 errors)
- [ ] Self-contained — no leftover `console.log`, no commented-out code, no `.env.local` changes
- [ ] If you touched a service in `services/`, add or update at least one integration test in `tests/`
- [ ] If you added a new env var, document it in `.env.example` with an inline comment

## Commit messages

Conventional commits, lowercase scope:

```
feat(cameo): auto-retry on consistency score < 75
fix(orchestrator): handle TTS timeout without dropping frames
docs(readme): clarify minimax tts model version
test(polish): add edge cases for diff algorithm
```

`Co-Authored-By: <name> <email>` trailers are welcome and expected when you co-developed a change with an LLM coding agent.

## House style & agent contracts

A few conventions keep the multi-agent pipeline maintainable. Follow them and your PR will read like the rest of the codebase:

- **Don't break the agent contracts.** Each agent's input/output shapes are declared in [`types/agents.ts`](types/agents.ts). The orchestrator wires agents together assuming those shapes — change a shape only with a matching update to every producer/consumer, and add a test that locks the new contract.
- **Pure logic in `lib/`, side effects in `services/`.** Anything decidable without the network (routing, prompt building, parsing, scoring, filter construction) belongs in `lib/` as a pure, unit-tested function. `services/` wraps the actual API/ffmpeg/DB calls. This split is why most of the suite is fast, deterministic unit tests.
- **Every external call has a fallback, and degradation is honest.** LLM / vision / image / video dispatch all run through cross-gateway fallback chains (see the router in `hybrid-orchestrator.ts`). When a shot degrades (retry, B-roll or Ken Burns fallback, missing video), record it in the quality ledger so the final report tells the truth instead of silently shipping a worse film. Never swallow a degrade to make a green number.
- **Match the surrounding code.** Same naming, comment density, and idiom as the file you're editing. Comments state constraints the code can't show — not narration of what the next line does.
- **Keys never leave `.env.local`.** No key values in commits, logs, or test fixtures. New env vars are documented in `.env.example` with an inline comment.

## Adding a new AI provider

Choose the matching guide for [text](docs/llm-providers.md), [images](docs/image-providers.md), [video](docs/video-providers.md) or [speech](docs/tts-providers.md). Follow the existing adapter for that media type. Document configuration in `.env.example`. Test success, rejected input and timeouts with a mock transport. Make retries and fallback costs visible. Keep live calls opt-in and separate from unit tests.

## Running marketing/asset scripts

Wind Comic ships with image-generation scripts under `scripts/` for marketing assets (banner, OG card, demo). They require a working `QINGYUNTOP_API_KEY` (or `OPENAI_API_KEY` against any OpenAI-compatible image endpoint). See `scripts/generate-marketing-assets.mjs` for the canonical example.

## Licensing

By contributing, you agree your contributions will be licensed under the [MIT License](LICENSE).
