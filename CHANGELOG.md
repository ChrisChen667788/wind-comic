# Wind Comic release notes · 版本说明

[All versions / 全量台账](VERSIONS.md) · [Git tags](https://github.com/ChrisChen667788/wind-comic/tags) · [Upgrade / 升级](docs/DEPLOYMENT.md) · [Maintainer workflow](docs/RELEASING.md)

The version ledger covers every release. GitHub Releases highlight selected milestones. Pin the full tag when reproducing an issue. The container uses the same number without the leading `v`.

## Release guide · 按任务查版本

| Workflow | Starting point | What to check after upgrading |
|---|---|---|
| Reuse 3D assets · 模型复用 | [v13.36.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.36.0) | Search before generating. Confirm the grade, channel and budget. |
| PostgreSQL · 双库迁移 | [v13.40.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.40.0) | Back up data and check sign-in, project ownership and job recovery on a copy. |
| Private demo · 演示隔离 | [v13.47.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.47.0) | Replace old public defaults. Keep the original data volume. |
| Concurrent budgets · 并发预算 | [v13.70.1](https://github.com/ChrisChen667788/wind-comic/tree/v13.70.1) | Prefer the patch for Node 20 test compatibility. Review pending reservations separately from settled costs. |
| Compositing · 成片下载 | [v13.73.1](https://github.com/ChrisChen667788/wind-comic/tree/v13.73.1) | Interrupted downloads preserve the previous file. |
| Verify distribution · 发布核验 | [v13.85.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.85.0) | Check both build workflows, tagged images and the mirror's published version. |
| Personal 3D credits · 本机积分 | [v13.86.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.86.0) | [Bind the local account](docs/tripo-desktop.md) and review the selected channel before generating. |
| First project · 开始创作 | [v13.87.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.87.0) | [Choose a workflow](docs/creator-guide.md) and check the demo setting before using live providers. |
| Recover camera settings · 恢复机位 | [v13.88.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.88.0) | Reopen the same shot in this tab and [restore the preview](docs/stage-models.md#关闭导演台后继续调整机位) before saving. |
| Preflight credits · 生成前核价 | [v13.89.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.89.0) | In engine health, check the grade and input type against the available credits. |
| Review charges · 核对积分 | [v13.90.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.90.0) | [Compare receipts, estimates and reuse](docs/stage-models.md#核对建模积分) separately for each channel. Earlier charges stay in the old ledger. |
| Resume a model task · 恢复建模 | [v13.91.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.91.0) | [Check the existing job](docs/stage-models.md#断线后核对原任务) before starting another paid request. |
| Verify local videos · 核对本地视频 | [v13.92.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.92.0) | Fetch the Git LFS files, then [run the release check](docs/RELEASING.md) with `--media --json` to list missing or mismatched MP4s. |
| Preview mirror changes · 预览镜像差异 | [v13.93.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.93.0) | [Compare the three repositories](docs/RELEASING.md) with `--mirrors="$MODEL_REPO" --json`. Review remote-only files and branch divergence before syncing. |
| Check video candidates · 开机前核对引擎 | [v13.94.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.94.0) | [Review engines by shot length and references](docs/video-providers.md#开机前核对). Professional mode rechecks the list before starting. If it changed, review any fallback costs before confirming. |
| Check references · 重画前核对参考图 | [v13.95.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.95.0) | [Review the selected images](docs/creator-guide.md#重画之前核对这一镜的参考图) and any text-only fallback. If the images change, review them again before redrawing. |
| Project inventory · 交片前核对缺件 | [v13.96.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.96.0) | [Preview the inventory](docs/project-manifest.md), locate missing files by shot and check the JSON offline. Transfer the originals separately. |
| Reorder shots · 插镜与调序 | [v13.97.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.97.0) | [Insert or move a shot](docs/timeline-order.md) and reopen the timeline. Check media, captions and reviews by shot. Render the new cut separately. |
| Script references · 分镜原稿出处 | [v13.98.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.98.0) | [Check the source scene and lines](docs/script-origin.md) after reordering a shot. Review excerpts and unresolved references against your copy of the script. |
| Read-only handoff · 只读交接包 | [v13.99.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.99.0) | [Prepare an offline ZIP](docs/project-handoff.md) from the export menu. Check the shot list, missing media and withheld fields before sharing. Local media is optional. |
| Inspect a handoff · 本机验包 | [v13.100.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.100.0) | [Check an original ZIP](docs/project-handoff.md#接收时检查) in your browser. See which media is missing or damaged without uploading the file or creating a project. |
| Import a copy · 导入独立副本 | [v13.101.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.101.0) | In My Projects, [preview the ZIP and confirm import](docs/project-handoff.md#另存为新项目). Verify the new draft and its media. The source project stays unchanged. Long scripts also avoid repeated scans during input validation. |
| Resume an import · 断点导入 | [v13.102.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.102.0) | [Reopen the original ZIP](docs/project-handoff.md#中断后继续导入) within 24 hours in the same browser and account. Retry missing files or recover a draft after losing the final response. |
| Recover moved originals · 找回本地原片 | [v13.103.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.103.0) | [Record checksums before moving files](docs/project-manifest.md#搬迁后找回本地媒体), then preview a match and confirm the upload. Local storage only, up to 128 MiB per file. PostgreSQL users should [migrate](docs/postgres-migration.md) before upgrading. |
| Compare deliveries · 比较交接清单 | [v13.104.0](https://github.com/ChrisChen667788/wind-comic/tree/v13.104.0) | [Compare two inventories locally](docs/project-manifest.md#比较交接清单). Review changed files and timeline captions separately. Older inventories may lack caption data. |
| Transfer edited captions · 交接校对过的字幕 | [v14.0.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.0.0) | [Check compatibility and rollback](docs/project-handoff.md). Select v2 on compatible installations to keep timing, edits and mute settings. Keep the default v1 for older readers. Test an isolated SQLite and PostgreSQL round trip with `npm run handoff:replay`. |
| Creative briefs · 五类创作简报 | [v14.1.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.1.0) | [填写和核对简报](docs/creator-guide.md#在创作页填写简报). Select a workflow in Create. Only the active brief is submitted. Preview omits the audience, channel and total duration. Unsubmitted notes last until you leave or reload the page. |
| Original script intake · 原稿分流 | [v14.2.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.2.0) | [保留原稿和对白](docs/creator-guide.md#有原稿时保留对白). Choose whether to keep the whole script, split it into shots or allow rewriting. Check speakers and line order before dubbing. Generating images, video and audio may still incur charges. |
| Manuscript lookup · 原稿定位 | [v14.3.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.3.0) | [从文件定位到原段](docs/script-origin.md#从文件定位到原段). Preview a local text file before replacing the editor. Reopen the matching revision to verify a paragraph, including repeated lines across explicit page breaks. |
| Duration planning · 时长试排 | [v14.4.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.4.0) | [按成片时长试排](docs/script-timing.md). Fit a locked script to a target length while keeping dialogue and end cards. Check the first overrun and export the estimates without script text. |
| Speaker review · 角色消歧 | [v14.5.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.5.0) | [按场次核对说话人](docs/script-origin.md#处理同名角色别名与称谓). Review possible aliases by scene and line. Confirm a merge or split without rewriting dialogue and undo up to ten consecutive edits. |
| Selective edits · 局部改稿 | [v14.6.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.6.0) | [仅采用部分润色建议](docs/selective-polish.md). Accept changes by line and reopen a saved revision. Conflicting saves stop before writing. |
| Review notes · 审稿批注 | [v14.7.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.7.0) | [给最新保存稿加批注](docs/selective-polish.md#给最新保存的稿件加批注). Discuss a line, resolve or reopen notes, and flag outdated references after a revision. |
| Script continuity · 剧本连戏 | [v14.8.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.8.0) | [送审前核对连戏](docs/script-origin.md#送审前核对连戏). Check handoffs, exits and continuous scenes in Chinese scripts. Follow both lines of evidence and recheck locally as you edit. |
| Script draft recovery · 原文暂存 | [v14.9.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.9.0) | [刷新后找回尚未保存的原文](docs/selective-polish.md#刷新后找回尚未保存的原文). Opt in on a private device to keep the current tab’s source text for up to 24 hours. Review changed versions before restoring. |
| Scene checklist · 拆镜确认单 | [v14.10.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.10.0) | [逐场核对拆镜结果](docs/script-origin.md#逐场确认拆镜结果). Review each scene independently before production. Export counts and review flags without names, locations, dialogue or notes. |
| Episode boundaries · 分集边界预览 | [v14.11.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.11.0) | [从已有长稿拆分剧集](docs/episode-boundaries.md). Move paragraph boundaries by mouse or keyboard, check timing and repeated lines, then apply the preview without starting generation. |
| Series facts · 剧集资料卡 | [v14.12.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.12.0) | [Track relationships, dates and places by episode](docs/series-facts.md). Updating later episodes preserves earlier settings. Back up and migrate PostgreSQL before upgrading. |
| Story-day wardrobe · 跨集造型日历 | [v14.13.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.13.0) | [Plan character looks by story day](docs/story-looks.md). Override a flashback shot without changing the rest of the episode. Saving does not regenerate any frames. Back up and migrate PostgreSQL before upgrading. |
| Recap review · 前情提要审核 | [v14.14.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.14.0) | [Review excerpts from earlier episodes](docs/recap-review.md) before producing a season. Changes to the source require another review before jobs can enter the queue. Back up and migrate PostgreSQL before upgrading. |
| Series continuity · 跨集引用检查 | [v14.15.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.15.0) | [Preview a new episode order](docs/series-continuity.md) and trace missing references back to individual shots. The saved series order stays intact. |
| Series pilot · 单集静音试制与整季审核 | [v14.16.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.16.0) | Render a silent [storyboard pilot](docs/series-pilot.md) locally before starting a season. Replacing the preview invalidates approval. Back up PostgreSQL and run the migration before upgrading. |
| Season budgets · 按集预估与限额派发 | [v14.17.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.17.0) | [Select episodes](docs/series-batch.md) within a cost estimate and worker limit. Choose deferred episodes again after checking the new estimate. |
| Episode recovery · 单集断点恢复 | [v14.18.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.18.0) | [Resume one failed episode](docs/series-batch.md) after checking saved progress. Episodes without a checkpoint start from the beginning. |
| Cut review · 跨集首尾对照 | [v14.19.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.19.0) | [Compare boundary frames](docs/series-batch.md) with timestamps from each episode and check the original dialogue against voice records. |
| Season delivery · 剧季资料交付 | [v14.20.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.20.0) | [Deliver a season](docs/series-batch.md) in numbered folders with scripts, review notes, subtitles and media checksums. Missing episodes keep their place. |
| Character revisions · 角色设定版本 | [v14.21.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.21.0) | [Compare character revisions](docs/character-editions.md) for appearance, costume and tone independently. Restoring an old value creates a new revision. Back up PostgreSQL and migrate before upgrading. |
| Reference image roles · 参考图分工 | [v14.22.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.22.0) | [Label character references](docs/character-editions.md) by purpose. When only one image is accepted, the front view takes priority. |
| Character match review · 新建前核对相近角色 | [v14.23.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.23.0) | [Review potential matches](docs/character-editions.md) across your own library and locked project characters before saving. Matching uses names, aliases and exact stored references. |
| Scene outfits · 按场次换装 | [v14.24.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.24.0) | [Assign an outfit to selected scenes](docs/character-editions.md) and inspect the inherited reference when you undo. Existing renders are unchanged. |
| Two-person blocking · 双人左右站位 | [v14.25.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.25.0) | [Bind screen positions](docs/character-editions.md) for two named characters. Swapping sides guides reference order without swapping voices or costumes. |
| Deployment checks · 部署诊断与源码证明 | [v14.26.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.26.0) | Check [deployment diagnostics](docs/DEPLOYMENT.md) and [verify source provenance](docs/RELEASING.md) before upgrading. |
| NAS diagnostics · 定位 NAS 启动故障 | [v14.163.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.163.0) | Distinguish mount and permission errors from locks and missing configuration. |
| Export space · 核算导出磁盘空间 | [v14.164.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.164.0) | Review disk estimates per resolution and keep the existing film if space runs low. |
| Media review · 清理前复核素材引用 | [v14.165.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.165.0) | Review references and retention before approving a cleanup plan. |
| Recoverable media · 恢复隔离素材 | [v14.166.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.166.0) | Restore quarantined files during the retention window. |
| Verified backups · 核对备份一致性 | [v14.167.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.167.0) | Check a database snapshot against its media manifest. |
| Storage transfer · 分批迁移媒体 | [v14.168.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.168.0) | Preview and resume a transfer without overwriting conflicting files. |
| Upgrade rehearsal · 在副本演练升级 | [v14.169.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.169.0) | Rehearse migrations twice on a backup and check project and budget data. |
| Diagnostic package · 按需导出诊断包 | [v14.170.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.170.0) | Choose diagnostic fields and preview the sanitized report before downloading. |
| Recovery report · 核对成片恢复结果 | [v14.171.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.171.0) | Check restored projects and decode films separately from playback on target devices. |
| Workspace capabilities · 核对工作区能力 | [v14.172.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.172.0) | Check workspace features and adapter requirements before importing. |
| Offline simulation · 离线模拟五类创作任务 | [v14.173.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.173.0) | Run five sample workflows without a provider and label their simulated output. |
| Portable preferences · 迁移个人偏好 | [v14.174.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.174.0) | Review transferable settings before applying them and undo changes locally. |
| Example projects · 导入五类示范工程 | [v14.175.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.175.0) | Preview five example projects with shot goals and manual checks. |
| Plugin compatibility · 核对插件兼容性 | [v14.176.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.176.0) | Inspect plugin requirements and exclude incompatible fallbacks. |
| Media benchmark · 复测本地媒体处理性能 | [v14.177.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.177.0) | Repeat media tests on one device and separate cold starts from cache hits. |
| Evidence review · 复核产品比较依据 | [v14.178.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.178.0) | Review sources and counterexamples behind comparison claims in both languages. |
| Milestone package · 汇总里程碑发布记录 | [v14.179.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.179.0) | Build an upgrade guide from tags and commits with patches counted separately. |
| Platform checks · 核对三端发行状态 | [v14.180.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.180.0) | Check each platform and distinguish a pending mirror from a failed release. |
| Delivery rehearsal · 用五类示范项目演练交付 | [v14.181.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.181.0) | Rehearse delivery with five local examples and keep real project acceptance pending. |
| First scene · 四行剧本试拆镜 | [v14.26.1](https://github.com/ChrisChen667788/wind-comic/tree/v14.26.1) | Follow the [quick start](README.md#quick-start) or [中文试用](README.zh-CN.md#quick-start). Expect a silent shot between two spoken lines. No data migration. |
| Cast references · 多人参考预览 | [v14.27.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.27.0) | [Compare per-shot reference limits](docs/character-editions.md#多人参考顺序), replace one actor in the reference list and reopen to check the order. No data migration. |
| Character continuity · 角色漂移复核 | [v14.28.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.28.0) | [Review successive appearances](docs/character-editions.md#复核角色漂移). Check that a rejected frame stays out of automatic references until all flags are cleared. No schema change. |
| Asset usage review · 素材授权记录 | [v14.29.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.29.0) | [Review media permissions](docs/asset-rights.md) for the intended MP4 use, including after transcoding. Back up PostgreSQL and run the migration first. |
| Per-shot recasting · 角色替换范围 | [v14.30.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.30.0) | [Check the cost and affected shots](docs/character-editions.md#按镜头换角) before changing a visual reference. Voices and lines stay with their original roles. |
| Character handoff · 角色交付卡 | [v14.31.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.31.0) | [Export a character card](docs/character-editions.md#导出角色交付卡) with local views, colors and a missing-item list. Check permissions again before sharing. |
| Model detail levels · 同物多档 | [v14.32.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.32.0) | [Switch model detail in place](docs/stage-models.md) |
| Model calibration · 模型单位校准 | [v14.33.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.33.0) | [Check model scale and ground alignment](docs/stage-models.md) |
| Model import confirmation · 模型入库确认 | [v14.33.1](https://github.com/ChrisChen667788/wind-comic/tree/v14.33.1) | [Preview before upload and check duplicate imports](docs/stage-models.md) |
| Model inspection · 模型几何体检 | [v14.34.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.34.0) | [Check geometry before uploading](docs/stage-models.md) |
| Blender round trip · Blender 往返 | [v14.35.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.35.0) | [Edit a working copy in Blender](docs/stage-models.md) |
| Model comparison · 模型候选比较 | [v14.36.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.36.0) | [Compare two model variants](docs/stage-models.md) |
| Per-instance visibility · 子部件选择 | [v14.37.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.37.0) | [Hide parts of a single model](docs/stage-models.md) |
| Local model lookup · 跨库相似物检索 | [v14.38.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.38.0) | [Find reusable models](docs/stage-models.md) |
| Model archive health · 归档健康页 | [v14.39.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.39.0) | [Check an archived model](docs/stage-models.md) |
| Restore from backup · 失效模型重连 | [v14.40.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.40.0) | [Restore a model and its preview](docs/stage-models.md) |
| Model cost review · 资产成本复盘 | [v14.41.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.41.0) | [Review per-shot model cost](docs/stage-models.md) |
| Placement locks · 场景坐标锁 | [v14.42.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.42.0) | [Placement locks](docs/stage-models.md) |
| Shot and reverse shot · 正反打机位对 | [v14.43.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.43.0) | [Shot and reverse shot](docs/stage-models.md) |
| Continuity across cuts · 越轴提醒 | [v14.44.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.44.0) | [Continuity across cuts](docs/stage-models.md) |
| Focal length comparison · 焦段对照板 | [v14.45.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.45.0) | [Focal length comparison](docs/stage-models.md) |
| Crop and overlay guides · 安全构图区 | [v14.46.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.46.0) | [Crop and overlay guides](docs/stage-models.md) |
| Camera keyframes · 运镜关键帧 | [v14.47.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.47.0) | [Camera keyframes](docs/stage-models.md) |
| Camera path review · 路径碰撞检查 | [v14.48.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.48.0) | [Camera path review](docs/stage-models.md) |
| Shot lighting · 布光组版本 | [v14.49.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.49.0) | [Shot lighting](docs/stage-models.md) |
| Camera handoff · 运镜交接 | [v14.50.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.50.0) | [Camera handoff](docs/stage-models.md) |
| Adaptive preview · 低性能预览 | [v14.51.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.51.0) | [Adaptive preview](docs/stage-models.md) |
| Storyboard layouts · 分镜密度切换 | [v14.52.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.52.0) | [Storyboard layouts](docs/creator-guide.md) |
| Compare candidate frames · 候选图对比与撤销 | [v14.53.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.53.0) | [Inspect a batch, pick a frame and undo](docs/creator-guide.md) |
| Trace references · 参考图来源追踪 | [v14.54.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.54.0) | [Review planned references for a shot](docs/creator-guide.md) |
| Edit shot action · 动作和固定外形分栏 | [v14.55.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.55.0) | [Change the action without overwriting character details](docs/creator-guide.md) |
| Copy selected shot fields · 镜头复制预览 | [v14.56.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.56.0) | [Review field changes and usage restrictions before copying](docs/creator-guide.md) |
| Split a comic page · 多格漫画分拆 | [v14.57.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.57.0) | [Adjust panel boundaries and keep bubbles attached when reading right to left](docs/creator-guide.md) |
| Review storyboard lettering · 文字校样 | [v14.58.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.58.0) | [Compare signs, speech bubbles and titles, then return a single shot](docs/creator-guide.md) |
| Mark areas on a storyboard · 焦点区域标注 | [v14.59.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.59.0) | [Mark subjects and areas to keep or change, even after zooming or rotating](docs/creator-guide.md) |
| Print storyboard review sheets · 连续故事板导出 | [v14.60.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.60.0) | [Review cleared local frames and dialogue by scene, including multi-page shots](docs/creator-guide.md) |
| Lock storyboard revisions · 分镜锁定清单 | [v14.61.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.61.0) | [Review each clip against its locked board and reopen one shot at a time](docs/creator-guide.md) |
| Pin project assets · 项目工作区 | [v14.62.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.62.0) | [Pin a character, scene, storyboard or clip and jump back to its original card](docs/creator-guide.md) |
| Trace clip inputs · 素材来源连线 | [v14.63.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.63.0) | [Follow a clip back through storyboard revisions and compare matching inputs](docs/creator-guide.md) |
| Canvas selection · 画布框选与分组 | [v14.64.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.64.0) | [Select, align and lock pipeline nodes, keep the graph intact and undo one move](docs/creator-guide.md) |
| Selective workflow replay · 工作流局部重跑 | [v14.65.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.65.0) | [Preview the affected steps, reuse valid results and rerun only what the target needs](app/workflow-studio/replay-panel.tsx) |
| Workflow recovery · 断线后找回工作流结果 | [v14.66.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.66.0) | [Check a disconnected run before retrying missing steps](docs/workflow-replay.md) |
| Search project assets · 从搜索结果回到原镜 | [v14.67.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.67.0) | [Find dialogue, shots and failed clips, then jump to the matching card](components/project/workspace-search.tsx) |
| Template inputs · 模板参数带入创作工坊 | [v14.68.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.68.0) | [Carry an idea, shot length and aspect ratio into an editable draft](lib/template-inputs.ts) |
| Public template fields · 跨账号分享模板 | [v14.69.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.69.0) | [Preview which fields other creators can use](lib/template-public.ts) |
| Template preview · 模板两镜试跑 | [v14.70.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.70.0) | [Check two sample shots before committing to a render](lib/template-sample.ts) |
| Template versions · 先比较模板版本再起片 | [v14.71.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.71.0) | [Compare shot counts, timing and estimates while retaining the draft](lib/template-revisions.ts) |
| Omni comparison · 管理员同帧试验 | [v14.72.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.72.0) | [Compare one frame with explicit consent and no automatic resubmission](docs/kling-omni.md) |
| Role references · 角色与主体逐一绑定 | [v14.73.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.73.0) | [Bind one to three roles, check duplicates and explicitly choose a frame-only trial](lib/omni-cast.ts) |
| Ordered references · 多图编辑保留参考顺序 | [v14.74.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.74.0) | [Check image counts, formats and reference order before a storyboard edit](lib/image-providers/edit-refs.ts) |
| Text placement · 分开处理画面文字、字幕和标志 | [v14.75.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.75.0) | [Choose where text belongs and export subtitles or transparent lettering locally](components/project/storyboard-text-action.tsx) |
| Video settings history · 回看开机时的视频参数 | [v14.76.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.76.0) | [Review the video settings and pricing basis saved for each run](lib/video-profile.ts) |
| Production limits · 按限额原因选择下一步 | [v14.77.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.77.0) | [Distinguish project limits from provider quota, throttling and service outages](lib/production-limit.ts) |
| Submission receipts · 先核对视频任务回执再决定是否重试 | [v14.78.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.78.0) | [Review uncertain video submissions before authorizing another attempt](lib/video-submission.ts) |
| Cost sources · 把实际回执和估算金额分开 | [v14.79.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.79.0) | [Separate provider charges from estimates and unknown amounts](lib/video-cost-evidence.ts) |
| Engine migration · 停服前预览受影响的项目 | [v14.80.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.80.0) | [Preview affected projects and undo a selected engine replacement](lib/video-migration.ts) |
| Trial reports · 用已有样本比较视频服务 | [v14.81.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.81.0) | [Compare usable outputs and elapsed time from existing trial reports](lib/video-trials.ts) |
| Task inbox · 按剧集和镜头接手待办 | [v14.82.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.82.0) | [Filter unresolved tasks by episode, shot, stage and assignee](app/dashboard/jobs/job-inbox.tsx) |
| Video retrieval · 取回失败时只重试下载 | [v14.83.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.83.0) | [Recover an accepted video without submitting a second generation](components/project/video-receipts-panel.tsx) |
| Rough cut · 只看已到片段也能检查镜序 | [v14.84.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.84.0) | [Preview available shots in sequence and keep missing shots visible](components/project/rough-cut.tsx) |
| Submission controls · 分别控制新提交和已受理任务 | [v14.85.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.85.0) | [Pause new work and track cancellation requests independently](components/project/video-control.tsx) |
| Recovery options · 按失败原因恢复任务 | [v14.86.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.86.0) | [Choose a recovery action using the recorded cause](lib/job-recovery.ts) |
| Batch recovery · 勾选需要恢复的任务，确认预计费用 | [v14.87.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.87.0) | [Select tasks to retry and review the estimate before confirming](app/dashboard/jobs/batch-recovery.tsx) |
| Worker leases · 工作进程失联后先查受理状态 | [v14.88.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.88.0) | [Keep one worker in charge and check upstream receipts after a lost heartbeat](lib/pipeline-worker.ts) |
| Queue fairness · 小任务不再排在整批长任务之后 | [v14.89.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.89.0) | [Balance short, long and waiting work across accounts](lib/queue-policy.ts) |
| Task notifications · 按需接收长任务进展 | [v14.90.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.90.0) | [Opt into completion, failure and review notifications](components/collab/notification-bell.tsx) |
| Recovery drill · 离线演练四个中断点 | [v14.91.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.91.0) | [Rehearse recovery with local receipts at four interruption points](scripts/queue-recovery-drill.cjs) |
| Project permissions · 把编辑权限和付费权限分开 | [v14.92.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.92.0) | [Check team roles before starting billable tasks](lib/project-permissions.ts) |
| Screening links · 只邀请对方看指定片段 | [v14.93.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.93.0) | [Share selected cuts with expiring screening links](docs/screening.md) |
| Frame notes · 直接在问题帧上标记修改区域 | [v14.94.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.94.0) | [Keep each note tied to a frame and media version](docs/frame-notes.md) |
| Revision review · 退回时指定责任人和复审要求 | [v14.95.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.95.0) | [Compare the original note with the replacement frame](docs/frame-review.md) |
| Parallel review · 美术、声音和导演分别审片 | [v14.96.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.96.0) | [Track art, sound and director decisions separately](docs/parallel-review.md) |
| Selection conflicts · 保留发生冲突的两份选片意见 | [v14.97.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.97.0) | [Resolve competing selections without losing either choice](docs/candidate-review.md) |
| Screening marks · 给审片副本加上识别码和有效期 | [v14.98.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.98.0) | [Identify a review copy without modifying the original](docs/screening.md) |
| Change list · 按镜头和分工导出修改清单 | [v14.99.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.99.0) | [Export current revision requests by role and shot](docs/review-changes.md) |
| Delivery confirmation · 把交付确认绑定到具体成片和字幕 | [v14.100.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.100.0) | [Confirm the exact media and caption versions](docs/film-confirmation.md) |
| Access revocation · 成员离组前预览影响范围 | [v14.101.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.101.0) | [Preview and verify access removal before sharing new links](docs/project-offboarding.md) |
| Role voices · 逐场核对角色音色 | [v14.102.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.102.0) | [Check voice assignments before recording](docs/voice-assignment.md) |
| Pronunciation · 按项目校对人名地名的读法 | [v14.103.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.103.0) | [Review readings alongside original captions](docs/project-pronunciation.md) |
| Speech timing · 预览对白气口后再采用 | [v14.104.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.104.0) | [Preview dialogue timing and restore a previous take](docs/dialogue-timing.md) |
| Voice auditions · 用同一段台词比较音色 | [v14.105.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.105.0) | [Compare authorized voices with the same lines](docs/voice-audition.md) |
| Recorded lines · 逐句换入补录音频 | [v14.106.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.106.0) | [Replace one line with a recorded take](docs/manual-dialogue.md) |
| Long lines · 处理画面放不下的台词 | [v14.107.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.107.0) | [Resolve long lines without cutting off dialogue](docs/dialogue-overrun.md) |
| Lip targets · 发送口型任务前核对说话人 | [v14.108.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.108.0) | [Check visible speakers before lip sync](docs/lip-target-review.md) |
| Dialogue mix · 按对白入点压低背景声 | [v14.109.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.109.0) | [Preview background levels around dialogue](docs/dialogue-mix.md) |
| Audio inspection · 定位削波和异常静音 | [v14.110.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.110.0) | [Locate clipping and silence in the mix](docs/audio-measure.md) |
| Audio stems · 分轨交付对白、环境声与配乐 | [v14.111.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.111.0) | [Deliver separate tracks with timing and missing file notes](docs/audio-stems.md) |
| Language editions · 分别维护译稿与译制成片 | [v14.112.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.112.0) | [Compare language editions and keep separate cuts](docs/language-editions.md) [Asset labels and stage checks · 素材库标签与导演台走查](https://github.com/ChrisChen667788/wind-comic/tree/v14.112.1) |
| Forms of address · 按人物关系复核译名称谓 | [v14.113.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.113.0) | [Review names and forms of address in context](docs/language-editions.md) |
| Translation segments · 逐句拆分与合并译文 | [v14.114.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.114.0) | [Split and merge translations without replacing approved text](docs/language-editions.md) |
| Reading speed · 按语言定位读不完的字幕 | [v14.115.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.115.0) | [Find captions that exceed the reading limit](docs/subtitle-speed.md) |
| Caption overlaps · 逐帧检查字幕与画面遮挡 | [v14.116.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.116.0) | [Inspect captions against overlay regions](docs/subtitle-mask.md) |
| Series captions · 跨集沿用字幕样式 | [v14.117.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.117.0) | [Review inherited captions and local overrides](docs/series-caption-styles.md) |
| Word timing · 逐词校对字幕时间 | [v14.118.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.118.0) | [Adjust word boundaries and preview the timing](docs/word-timing.md) |
| Caption exchange · 往返校对 SRT 和 VTT | [v14.119.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.119.0) | [Review subtitle changes before import](docs/caption-files.md) |
| Language review · 分派译稿复审并保留已审版本 | [v14.120.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.120.0) | [Review translations after shot order changes](docs/language-editions.md) |
| Language packages · 打包已确认的多语字幕和术语 | [v14.121.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.121.0) | [Export approved captions and terminology](docs/language-package.md) |
| Edit timebase · 核对长片的分数帧率与轨道起点 | [v14.122.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.122.0) | [Check the timebase before converting a timeline](docs/edit-timebase.md) |
| Frame trimming · 逐帧修剪镜头首尾 | [v14.123.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.123.0) | [Trim and verify the source before export](docs/clip-trim.md) |
| Insert and overwrite · 对比插入和覆盖对各轨的影响 | [v14.124.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.124.0) | [Preview the track changes before applying an edit](docs/timeline-splice.md) |
| Proxy playback · 用代理预览并从原片导出 | [v14.125.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.125.0) | [Check the original when exporting from a proxy preview](docs/clip-trim.md) |
| Speed curves · 保存镜内变速曲线 | [v14.126.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.126.0) | [Review the output duration of a speed curve](docs/clip-trim.md) |
| Transition handles · 短镜头转场前检查可用帧 | [v14.127.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.127.0) | [Resolve transitions with insufficient handles](docs/clip-trim.md) [Linux dissolve fix · Linux 短镜头叠化修复](https://github.com/ChrisChen667788/wind-comic/tree/v14.127.1) |
| Source color · 合成前核对色彩范围 | [v14.128.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.128.0) | [Check color range before joining clips](docs/clip-trim.md) |
| Render recovery · 继续被中断的离线渲染 | [v14.129.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.129.0) | [Resume a render using verified segments](docs/offline-render.md) |
| Timeline exchange · 对照剪映草稿和 AAF 交换文件 | [v14.130.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.130.0) | [Inspect exchange files and relink sources](docs/exchange-check.md) |
| Delivery inspection · 交付前定位成片异常 | [v14.131.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.131.0) | [Inspect the delivered film before handoff](docs/delivery-inspection.md) |
| Brand kits · 分商品管理品牌资产 | [v14.132.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.132.0) | [Check brand identity and rights by product](docs/brand-kits.md) |
| Product facts · 核对卖点依据 | [v14.133.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.133.0) | [Trace product claims to approved sources](docs/product-facts.md) |
| Product protection · 保留包装原图 | [v14.134.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.134.0) | [Check protected packaging against the original image](docs/product-protection.md) |
| Product views · 按镜头选用商品实拍 | [v14.135.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.135.0) | [Choose an approved view for each shot](docs/product-views.md) |
| Opening variants · 对比三组广告开头 | [v14.136.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.136.0) | [Compare three openings on the same cut](docs/opening-lab.md) |
| Notice layout · 核对必留文字的可读性 | [v14.137.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.137.0) | [Review disclosure placement and reading time](docs/notice-layout.md) |
| Client versions · 分市场登记客户版本 | [v14.138.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.138.0) | [Review each market and client approval separately](docs/client-versions.md) |
| Approved layers · 成批更换已批准的价签 | [v14.139.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.139.0) | [Update approved price layers without regenerating video](docs/layer-batch.md) |
| Production sources · 逐镜说明制作来源 | [v14.140.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.140.0) | [Trace the source of each shot](docs/production-sources.md) |
| Channel package · 下载渠道发行包 | [v14.141.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.141.0) | [Package media and delivery details for a channel](docs/channel-package.md) |
| Location cards · 景点资料卡 | [v14.142.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.142.0) | Find a site by district or alias and check its photo source before reuse. |
| Shot origins · 标记实景与复原镜头 | [v14.143.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.143.0) | Label each shot as filmed, reconstructed, imagined or pending review. |
| Landmark review · 对照地标外观 | [v14.144.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.144.0) | Compare a frame with its reference and flag differences in the structure. |
| Itinerary check · 核对游览顺序 | [v14.145.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.145.0) | Check for missing or reordered stops against your itinerary. |
| Season and lighting · 复核季节与光照衔接 | [v14.146.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.146.0) | Review changes in weather and light between shots and explain intentional cuts. |
| Historical sources · 追溯史料引用 | [v14.147.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.147.0) | Link narration to dated sources and revisit citations after a rewrite. |
| Pronunciation review · 方言与地名试听 | [v14.148.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.148.0) | Listen to local recordings before approving pronunciations for place names. |
| Filming permits · 核查文旅素材授权期 | [v14.149.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.149.0) | Find affected shots and editions before a filming permit expires. |
| Documentary review · 多方事实审核 | [v14.150.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.150.0) | Track separate decisions on facts, images and subtitles. |
| Documentary dossier · 导出纪实交付档案 | [v14.151.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.151.0) | Export a timecoded record of sources and reviews with a separate public copy. |
| Continue working · 继续制作上次的镜头 | [v14.152.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.152.0) | Return to your last shot or find unfinished work if it was removed. |
| Command search · 全局命令搜索 | [v14.153.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.153.0) | Find shots, characters, tasks and actions without resubmitting a job. |
| Mobile review · 手机单手审片 | [v14.154.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.154.0) | Swipe between shots, mark a frame and undo on a phone. |
| Touch controls · 触屏调整导演台 | [v14.155.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.155.0) | Nudge a scene object on a touchscreen, toggle snapping and undo moves. |
| Keyboard review · 键盘逐镜批注 | [v14.156.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.156.0) | Open a frame note by keyboard and return focus to the shot when closing it. |
| Progress announcements · 读屏任务进度 | [v14.157.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.157.0) | Announce task state changes without repeating each poll. |
| Accessible task states · 低动态与高对比提示 | [v14.158.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.158.0) | Read status changes with reduced motion or forced colors enabled. |
| Thumbnail loading · 按需加载分镜缩略图 | [v14.159.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.159.0) | Browse a long storyboard while loading only nearby thumbnails. |
| Offline editing · 断线暂存译句 | [v14.160.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.160.0) | Compare edits after reconnecting and recover a recent draft without rerunning generation. |
| Creator benchmark · 测量五条创作路径 | [v14.161.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.161.0) | Measure five workflows under matching conditions and inspect failures separately. |
| Deployment checks · 部署预检 | [v14.162.0](https://github.com/ChrisChen667788/wind-comic/tree/v14.162.0) | Check storage, tools and database readiness without changing the deployment. |

升级前备份数据库和素材。先在副本上验证登录、旧项目打开、任务恢复和导出。出现异常时保留现场，用对应版本的备份恢复，避免让旧程序直接写入已经升级的库。

## Archive · 早期开发记录

The entries below describe the original public release and its development notes. For current changes, open the [version ledger](VERSIONS.md).

### Added
- **Multi-character face lock — Phase 1** (`/dashboard/create`) — upload 1-3 main character faces (主角 A / B / C) at creation time with name + role preset (lead 125 / antagonist 125 / supporting 100 / cameo 80) → cw. Files via local upload **or** image URL. Persisted in new `projects.locked_characters` JSON column; first character is also synced into the existing `primary_character_ref` for backward-compat with the v2.9 single-face orchestrator path. Project page shows a colored badge with all locked characters.
  - New endpoint: `POST /api/upload/character-face` (multipart **or** `{imageUrl}` JSON; size cap 10 MB; protocol whitelist `http(s):` / `data:`)
  - New component: `components/create/character-lock-section.tsx`
- **Multi-character face lock — Phase 2** — per-shot character routing now actually works: `pickConsistencyRefs` matches `shot.characters` against `lockedCharacters[].name` (exact normalized + safe-substring fuzzy) and uses the matched character's own `imageUrl` + per-character `cw` instead of always defaulting to the first locked face. When two or three locked characters appear in the same shot, the first match becomes the `--cref` and the rest are passed as `referenceImages` so MJ/Minimax can see all the faces it needs to lock.
  - New `LockedCharacter` type + `matchLockedCharactersInShot()` helper (exported from `lib/consistency-policy.ts`)
  - `ConsistencyPick` extended with `extraCrefs?: string[]` and `reason.matchedLockedName`
  - New cref priority: `matched-locked > user-locked > character-sheet > first-character`
  - New `cwTier`: `matched-locked` (uses the per-character `cw`)
  - `services/hybrid-orchestrator.ts`: new `setLockedCharacters()`, threaded into `renderSingleShot`'s `progressiveRefs` chain
  - `tests/locked-characters-routing.test.ts` — 13 unit tests covering name normalization, single/multi match, false-positive guard (single-char locked names rejected), priority over `primaryCharacterRefLocked`, per-character cw, `extraCrefs` ordering, cw clamping
- **Multi-character face lock — Phase 3** — `services/cameo-retry.ts` now scores each matched locked character independently (parallel `Promise.all`) and gates retry on the **min** score (the weakest character). Backward-compat: when `additionalReferences` is empty/undefined the single-character path is byte-identical to v2.12.0 (existing 17 cameo-retry tests unchanged).
  - `CameoRetryInput` gains `additionalReferences?: Array<{url, name?}>` — each gets its own vision call
  - `CameoRetryOutcome` gains `perCharacterScores?: Array<{name?, score, reasoning}>` — exposes per-character breakdown for future dashboard work; only present in multi-char shots
  - `finalScore` and `firstScore` now report the **min** across all characters in multi-char shots — so "主角 90 / 配角 60" still triggers retry instead of averaging to 75 and silently passing
  - Rollback logic also uses min-comparison: regen rolls back if any character's score drops below the original min
  - Partial vision-null tolerance: if some characters' vision calls fail, the gate uses the min of valid scores (only when ALL fail does it skip retry)
  - Orchestrator wires `refsPick.extraCrefs` into `additionalReferences` with names looked up from `lockedCharacters`
  - `tests/cameo-retry-multi.test.ts` — 8 new tests: backward-compat (empty additionalReferences omits perCharacterScores), all-pass / partial-fail / regen-rollback / partial-vision-null / all-vision-null / threshold-boundary
- **Hailuo-2.3-Fast video fallback** (`MinimaxService.generateVideoFast()`) — wired into the orchestrator's Pass-B T2V chain. New chain order: `Veo-T2V → Hailuo-2.3 → Hailuo-Fast → Kling-T2V → Ken Burns animatic`. Hailuo Fast has its own daily quota independent of standard Hailuo-2.3; placed **before Kling** so the same-account fallback (more predictable cost / response / failure mode) is tried first, with Kling kept as the final real-video attempt before falling through to a still-frame composite. Model name overridable via `MINIMAX_FAST_VIDEO_MODEL` (default `MiniMax-Hailuo-2.3-Fast`).
- **Hailuo-2.3-Fast video fallback** (`MinimaxService.generateVideoFast()`) — wired into the orchestrator's Pass-B T2V chain. New chain order: `Veo-T2V → Hailuo-2.3 → Hailuo-Fast → Kling-T2V → Ken Burns animatic`. Hailuo Fast has its own daily quota independent of standard Hailuo-2.3; placed **before Kling** so the same-account fallback (more predictable cost / response / failure mode) is tried first, with Kling kept as the final real-video attempt before falling through to a still-frame composite. Model name overridable via `MINIMAX_FAST_VIDEO_MODEL` (default `MiniMax-Hailuo-2.3-Fast`).

- **Sprint A.4 — Cameo dashboard per-character viz** — the storyboard-tab widgets now consume Phase 3's `perCharacterScores`. Each badge popover, when there are 2+ matched characters in the shot, renders an inline horizontal bar chart: `角色名 ▕▇▇▇▇▇░░░ 60`, with the same red/amber/green palette per row. Single-character shots are byte-identical to the v2.12.0 layout (graceful fallback when `cameoPerCharacterScores` is absent or has only 1 entry). Adds `aria-label` to the badge button so the dashboard is accessible.
  - `Storyboard.cameoPerCharacterScores?: Array<{name?, score, reasoning?}>` exposed on the wire; orchestrator pipes `cameoOutcome.perCharacterScores` straight through to the storyboard JSON
  - `tests/cameo-storyboard-widgets.test.tsx` — 16 tests: score → color band (green/amber/red), popover open + reasoning quote + retry summary + final cw, multi-char per-character bars (3 chars / vision-null dash / unnamed fallback), `CameoSummary` stats (avg / lowCount / retried), batch retry button click + disabled-while-retrying

### Tests
- `380/380` vitest passing · `tsc --noEmit` 0 errors

---

## [2.12.0] — 2026-04-26 — Initial public release

First open-source release of Wind Comic. Wraps a year of internal development on a multi-agent AI pipeline that turns a one-line idea into a finished short-form drama.

### Added
- **Cameo Vision Auto-Retry** — character face consistency below score 75 triggers automatic retry with progressive reference boost (`services/cameo-retry.ts`, 17 unit tests)
- **Polish Studio Pro** — McKee/Field/Seger framework, dual-tier polish, industry audit card, LCS diff panel, Word/Markdown export, 10-version history
- **Cinematic agent ensemble** — Writer / Director / Producer / Editor agents with budget plans, voice fingerprints, McKee critic skill
- **6-dimension character extraction** — gender / age / skin / build / wardrobe / personality LLM-driven traits
- **Scene anchoring + 3-tier `cw`** — locked face (125) / lead (100) / supporting (80) consistency policy
- **14 cinematic transition vocabulary** — match-cut / j-cut / l-cut / whip-pan / cross-fade
- **TTS / BGM resilience** — silent mp3 fallback, time-axis preservation on TTS failure, audio warnings
- **Project AIGC readiness badges** on dashboard (red/yellow/green)
- **Agent chat sidebar** with 7 SSE-streamed agents

### Changed
- LLM provider abstracted behind `OPENAI_BASE_URL` — any OpenAI-compatible proxy works
- Image gen routed through unified router: MJ → Minimax `image-01` → flux.1-kontext-pro → fal/ComfyUI
- Video gen routed through: Minimax `MiniMax-Hailuo-2.3` → Veo `veo3.1-fast` (via qingyuntop) → Kling fallback
- Storyboard type extended with `cameoScore / cameoRetried / cameoAttempts / cameoFinalCw / cameoReason` fields
- TTS migrated to Minimax `speech-2.8-hd`, music to `music-2.6`

### Fixed
- `serve-file` Range request crash on large MP4
- TTS hex decoder for byte-encoded responses
- 1026 sensitive-word net for Minimax compliance
- Hydration mismatch on dashboard project list
- Mascot speech bubble overlap with progress bar

### Performance
- 313 → 343 tests passing (added 30 tests for Cameo retry, character traits, polish API)
- TypeScript strict mode: 0 errors
- Single-fork test runner to handle SQLite write contention

### Open roadmap (Sprint A continuation, Sprint B, Sprint C)
- Sprint A.2: User-face → 6-dim traits reverse extraction
- Sprint A.3: Character Bible cross-project persistence
- Sprint A.4: Cameo dashboard embedded in storyboard tab
- Sprint B: j-cut / l-cut audio realization, subtitle animation, beat-driven editing
- Sprint C: Stripe 4-tier subscription, GitHub Actions CI/CD, U2V reference-driven

See [ROADMAP.md](ROADMAP.md) for the full plan.

---

## Pre-release internal development (not publicly distributed)

Wind Comic was developed privately from 2026-03-22 through 2026-04-25 before this open-source release. Major internal milestones (v0.1 → v2.11) are not separately tagged in the public repository — `v2.12.0` is the first version with a public commit history.
