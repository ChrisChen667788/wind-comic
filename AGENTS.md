<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Releasing(发版)

发版前先读 [`docs/RELEASING.md`](docs/RELEASING.md)。最要紧的三条:

1. **不要自己挑版本号。** 版本号只在发版那一刻由 `npm run release -- start` 从 `origin/main` 算出来。
   计划、分支名、worktree 名、测试文件名、代码注释里都不要预先写「v13.x」—— 用主题名(`tests/minimax-fallback-default.test.ts`、`release/competitor-table`)。
2. **发版提交用 `npm run release -- commit`。** 它保证标题是 `vX.Y: …`;回填提交号的脚本只认这个前缀。
3. **推送用 `npm run release -- publish`。** 它先核对台账和 preflight,再把 `main` 和 tag 一起原子推送;
   被拒就说明别的会话先发了一版,合并 `origin/main` 后再跑一次 `start`,它会给你改号。
