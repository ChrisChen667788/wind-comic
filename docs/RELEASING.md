# 发版规范

这个仓库的规矩一句话说完:**一个版本 = `main` 上的一次发版提交 = `VERSIONS.md` 里的一行 = 一个 tag**。

发版的人不止一个 —— 好几个互不相通的会话、不同的账号都在往 `main` 推。所以流程不能靠谁记得,
要靠一条命令和一道检查。这份文档就是那条命令的说明书。

> 在仓库里干活的 AI 会话:`AGENTS.md` 里有三条最要紧的,先读那三条。

---

## 1. 版本号

### 只在发版那一刻取

```bash
npm run release -- start
```

它从 **`origin/main`** 的 `package.json` 算下一个号(不看你本地的),改 `package.json`、
回填上一版的提交号、在 `VERSIONS.md` 顶上给这一版占一行。

**不要预先占号。** 计划文档、分支名、worktree 名、测试文件名、代码注释里都不写「v13.x 会做什么」。
用主题名:

| 别这样 | 这样 |
|---|---|
| 分支 `release/v13.19-competitive` | `release/competitor-table` |
| `tests/v13-20-minimax-ref-capacity.test.ts` | `tests/minimax-ref-capacity.test.ts` |
| 计划里写「v13.21 做语言持久化」 | 「竞品表之后做语言持久化」 |

预先占号出过的事:两个会话各开了一个叫 v13.19 的工作目录;v13.14–v13.16 做完没发,后来并进
v13.18,三个号就此作废(见 §7)。已有的带版本号的文件名不用改。

### 三段各是什么意思

| 段 | 什么时候动 | 例 | 命令 |
|---|---|---|---|
| 次版本 | 每一次正常发版 | 13.22.0 → 13.23.0 | `start`(默认) |
| 补丁 | 给**刚发出去的那一版**打补丁,不带新能力 | 13.8.0 → 13.8.1 | `start --patch` |
| 主版本 | 里程碑,由 owner 决定 | 13.x → 14.0.0 | `start --major` |

机器人往 `main` 推的 `chore(assets): 刷新 star 历史曲线 [skip ci]` 不是发版,不占号。

---

## 2. 一次发版,从头到尾

在自己的 worktree 里做(约定放在 `~/ai-comic-studio-wt/` 下),不要在主仓库目录里直接改。

```bash
git fetch origin && git merge origin/main        # 先站到最新的 main 上
# …改代码、写测试…

npm run release -- start                         # 取号;在 VERSIONS.md 顶上占一行
```

然后把 `VERSIONS.md` 顶上那一行的 `TODO` 写成这一版的说明。规矩:

- 整段写在**一行**里;说明里要用竖线就写成 `\|`(否则 GitHub 上那一行会错位)。
- 写清楚三件事:交付了什么、怎么验证的、**没做什么 / 已知限制**。
- 测试数用 `__FILES__` 这类占位先空着也行,但发布前必须填上 —— 留着占位过不了检查。

```bash
node scripts/sync-doc-stats.mjs                  # README / 营销文档里的测试数、版本数
node scripts/gen-modelscope-intro.mjs            # ModelScope 介绍页(由 README 生成)
npx tsc --noEmit -p .
npm run gate:consumer
npx vitest run --maxWorkers=2                    # 全量,约 6 分钟;把结果填进那一行

npm run release -- commit -m "一句话说这一版做了什么"
npm run release -- publish
```

`commit` 会把标题写成 `v13.23: 一句话…`(补丁版是 `v13.8.1: …`)。要写更长的提交说明,
用 `-F 文件`:第一行不带版本前缀它会补上,带了就核对对不对。

`commit` 用的是 `git add -A`,所以提交前它会看一眼**还没进仓库的新文件**:有像是装着密钥或凭据的
(`.env.production`、`*.pem`、`id_rsa`、`credentials.json` 这类)就停下,不替你提交。
`.gitignore` 也已经把 `.env.<环境>` 一类全部挡住(示例文件 `.env.example` 除外)。
这两道都只是兜底 —— 真 key 不要放进仓库目录。

`publish` 做五件事,任何一件不过就停(停下时远端没有任何变化,本地也不留 tag):

1. 工作区是干净的;
2. `verify --publish`:台账规则(§6)+ 号比远端新 + 最后一次提交的标题是这一版的;
3. `origin/main` 没有在你取号之后往前走,远端也还没有这个 tag;
4. `npm run preflight`(与 CI 的 Security job 逐步对应);
5. 打 tag `vX.Y.Z`,然后 `git push --atomic origin HEAD:main refs/tags/vX.Y.Z`。

`--atomic` 的意思是 `main` 和 tag 要么都上去,要么都不动。

### 推上去之后

```bash
gh run list --repo ChrisChen667788/wind-comic --commit <提交号>
```

- 等 **CI**(6 个 job)和 **Docker image** 两个工作流都绿。本地全绿推不出 CI 会绿。
- 从 CI 日志里读测试数(CI 上比本机多跳过 1 条是正常的)。
- 回主仓库目录 `git merge --ff-only origin/main`,删掉 worktree 和分支。
- ModelScope 同步(`npm run ms:sync`)和 GitHub Release 由 owner 自己触发,不在这个流程里。

用已登录 GitHub 的 `gh` 做只读复核，`TAG` 填本次实际发布的完整标签。

```bash
node scripts/release-evidence.mjs "$TAG"
```

在目标版本的完整工作目录根部运行 `node scripts/release-evidence.mjs "$TAG" --media --json` 可逐个核对本地视频。脚本会读取该提交中的 MP4 大文件指针，核对实际文件头、字节数和 SHA-256，遇到未展开的指针、空文件、HTML 错页或摘要不符就列出失败文件并以非零状态退出。请先用 Git LFS 取回媒体，历史版本在相应的独立目录核对。这个检查没有测试远端下载、视频解码或画面质量。

如需对照三个远端，先把 ModelScope 仓库的 `master` 快进到最新提交。仅核对 Git 对象时可跳过下载 LFS 实体。以下命令在 Wind Comic 主库中执行，`MODEL_REPO` 指向本地 ModelScope 克隆的根目录。

```bash
node scripts/release-evidence.mjs "$TAG" --mirrors="$MODEL_REPO" --json
```

脚本同时核对 GitHub 与 AtomGit 的主线和当前标签。报告中的 `atomGit.relation` 表明主线一致、落后、超前、分叉、缺失或关系未知。若本机有镜像提交，`atomGit.changes` 会列出两个提交之间的文件差异。缺少相应 Git 对象时该字段为 `null`。脚本不会自动拉取对象。标签单独核对，主线一致但标签缺失也会报错。

脚本逐文件比较 ModelScope 和源提交的内容及可执行权限。接受与介绍页一致的模型卡、指向已有 LFS 文件的单文件规则和内容摘要相同的 LFS 指针。远端独有文件列入 `remoteOnly`，缺件列入 `missing`，其他差异列入 `different`。出现差异会返回非零状态，命令不推送或删除文件。报告可能含远端独有路径，请先审阅再分享。

脚本按提交、推送事件和分支核对 6 个 CI 任务，以及 main 和 tag 各自的 amd64、arm64 构建和合并任务。远端 main 前进、运行未结束或任务跳过都会返回非零退出码。用 `--json` 可保存包含运行链接的记录。复核旧版时先拉取完整历史和标签，加 `--historical` 允许 main 前进，但仍要求目标提交在 main 历史中。该检查适用于当前工作流，不核验镜像仓库的实时下载状态。


---

## 3. 两个会话撞上了

`publish` 被拒,或者 `start` 说「当前分支不包含 origin/main 的最新提交」,都是同一件事:
**别的会话先发了一版**。

```bash
git merge origin/main          # VERSIONS.md 多半会冲突:两边都在同一位置加了一行 —— 两行都留下
npm run release -- start       # 发现你占的号已被发掉,把你那一行改成新的号
# 重新跑测试(对方的改动现在在你的树里了)、把新的测试数填进去
npm run release -- commit -m "…"
npm run release -- publish
```

解冲突时**两行都要留下**。`start` 是这样认出哪一行是你的:本地出现了两行同号、提交号都是 `待填`,
其中原文和远端不一样的那一行。只留下一行的话,它会被当成对方已经发出去的那一行。

---

## 4. 合入别人的 PR

想让 GitHub 把 PR 显示成 **Merged**,它的提交得原样出现在 `main` 上:

```bash
git fetch origin 'refs/pull/93/head:refs/remotes/pr/93'
git merge --no-ff refs/remotes/pr/93 -m "Merge pull request #93: <PR 标题>"
# 需要补的修正,作为发版提交的一部分放在合并提交上面
```

- PR 如果被关过,**先重开再推** —— 关着的 PR 不会因为提交进了 `main` 就变成 Merged。
- fork 来的 PR,CI 不会自动跑。合之前在 worktree 里把它和最新的 `main` 合一下,跑全量测试。
- 先核对它说的技术事实(型号是否在役、接口字段),再审代码。来源是批量账号不是拒绝理由。

### Dependabot

逐版本发版,所以 Dependabot 的 PR 不逐个点合并,而是并进下一版:

1. `package.json`:照 PR 的 diff 逐行改,**只改 dependencies / devDependencies / optionalDependencies 三段**。
   `overrides` 里的 `"postcss": "$postcss"` 这类引用写法不能被改成字面版本号。
2. `npm install --package-lock-only --ignore-scripts`。
3. 逐条核对 lockfile 里版本变了的条目是不是等于 PR 里的版本;npm 解析得比 PR 新的,照 PR 的条目钉回去。
4. `PUPPETEER_SKIP_DOWNLOAD=1 npm ci`,再跑测试。

推上去后,分组 PR 几分钟内会自动关闭;开了超过 30 天的要手动关,留一句在哪一版并入的。

---

## 5. tag 和镜像

- 从 **v13.23.0** 起每次发版都有 tag。更早的版本在 2026-12-08 补过一次:主表里有提交号的(v12.373.0 起)都有 tag 了;
  再早的版本没有,要回到某一版,去 `VERSIONS.md` 找提交号。
- 推 tag 会让 Docker 工作流再构建一次,产出带版本号的镜像(`ghcr.io/chrischen667788/wind-comic:13.23.0`);
  推 `main` 那一次产出 `latest`。两个事件分别做双架构构建和冒烟测试。自 v13.90 起，按完整提交号[串行合并](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)，先完成的一方创建 `commit-<完整 SHA>`。后一方复用相同的[镜像索引](https://docs.docker.com/reference/cli/docker/buildx/imagetools/create/)，所有发布别名均回读摘要。重跑已过期的主线任务不更新 `latest`。遇到无权限、网络错误或架构缺失时检查合并任务日志，恢复后只重跑失败任务。
- v13.89.0 的主线与标签曾从同一提交独立构建，两个索引均通过了双架构冒烟测试，但内容摘要不同。复查旧部署请记录实际使用的镜像摘要，不能只凭 Git 提交认定二进制完全相同。
- `npm run release -- tags` 列出主表里还没有 tag 的版本,`--apply` 只在本地建。
  **给历史版本补 tag 要不要推上去,由 owner 决定** —— 这份工具不替你推,只把推送命令打印出来。
  那条命令逐个点名新建的 tag(`git push origin refs/tags/vX.Y.Z …`)。**不要用 `git push origin --tags`**:
  它会把本机所有 tag 一起推上去,而本机 checkout 里可能有不该公开的(改写历史前的备份 tag、早期带日期的旧 tag)。
  一次推完即可:按 GitHub 文档,一次推送超过三个 tag 时不会触发工作流,
  所以不会引出上百次镜像构建;相应地,那些历史版本也不会有带版本号的镜像。
- GitHub Release 只给里程碑版本发,由 owner 决定;不是每一版都发。

---

## 6. 台账规则(`npm run release -- verify`)

preflight 和 CI 都会跑。它查:

| 规则 | 为什么 |
|---|---|
| `package.json` 的版本是严格的 `X.Y.Z` | |
| `VERSIONS.md` 里有且只有一行是它,并且是主表的第一行 | 改了版本号没写说明,或写了说明没改版本号 |
| 全表没有重复的版本号 | 两个会话取了同一个号、合并时两行都留下了 |
| 主表每一行恰好 4 列 | 说明里没转义的竖线会让那一行在 GitHub 上错位 |
| 日期是真实日期,不在未来 | 抄上一行时忘了改 |
| 提交号是 `待填` 或十六进制 | |
| 主表自上而下严格递减 | 行放错了位置 |
| 同一大版本里跳过的号都登记在 `scripts/release-ledger.json` | 跳号要么是漏了一行,要么是有意作废 —— 得说清是哪一种 |
| 第一行的说明里没有 `TODO` / `__X__` 占位 | |
| 把当前版本号写进 `package.json` 的那次提交,标题以 `vX.Y` 开头 | 回填提交号的脚本只认这个前缀 |

「主表」是从当前版本那一行开始、往下连续的版本行(现在到 v12.373.0)。更早的表格形态不一
(v2.x 的 P0 标签、一行多个提交号),不按这套规则管。

另有一道 `npm run check:version-hashes`,查每一行的提交号在 `main` 的历史里找得到、非当前版本的行不是 `待填`。

`npm run release -- fix-rows` 能就地修两种格式毛病:行尾少了竖线、说明里的竖线没转义。

---

## 7. 作废的号

登记在 `scripts/release-ledger.json`。

| 号 | 原因 |
|---|---|
| v13.14.0 / v13.15.0 / v13.16.0 | 做完没推。2026-11-04 先推了 v13.17,排在前面的这三项单独发的话版本号比 `main` 低,于是 2026-11-15 并进 v13.18.0。代码注释和测试文件名里的 v13.14 / v13.15 / v13.16 指的是 v13.18 的第 ① / ④ / ③ 项 |
| v12.450.0 | 没有用过,原因当时没有记下来 |

更早还有一个没用过的 v12.89(不在主表范围内,不受检查约束)。

---

## 8. 这套规范之前留下的东西

- **v13.20.0 的提交标题是 `release: v13.20.0 …`**,不以 `v` 开头,回填脚本认不出,它那一行的提交号是手工填的。
  已经推上 `main` 的提交不改写历史 —— 留着,这里记一笔。
- **2026-12 第一次跑 `verify`,主表里查出 18 处**:10 行说明里有没转义的竖线、6 行行尾少竖线、
  v12.394.0 和 v12.399.0 两行被放在了主表前面。都已改正。
- 旧的 `scripts/release.sh` 描述的是另一套流程(要求在 `main` 上、标题 `chore(release): vX`),没人照着做,已删。

## ModelScope 提交检查

在目标提交上运行 `npm run ms:sync -- --dry-run`，检查 Git 归档、私有配置文件和介绍页。这个命令不需要 ModelScope 令牌，也不上传。工作区没有提交的改动（包括介绍页）会被忽略。提交前仍要检查素材内容及文件元数据。

需要同步时由维护者执行 `npm run ms:sync`，只更新介绍页可用 `npm run ms:sync -- --card-only`。两种方式都使用当前提交的归档。拒绝链接、数据库、密钥文件和本地环境文件。不要在命令行中传令牌。

同步前后可运行 `npm run ms:sync -- --verify-only`，无需令牌。它读取当前提交，核对远端模型卡、`package.json` 和 `package-lock.json` 的内容（忽略换行格式和末尾空白），同时核对依赖锁根版本。只核对介绍页可追加 `--card-only`。任一文件无法读取、内容为空或不一致都会返回非零退出码。上传后遇到缓存延迟可稍后只读复查。此检查不覆盖每个素材文件。

## 离线核对一段版本历史

在带完整历史和正式标签的仓库根目录运行下列示例。把起止标签换成实际要比较的版本，输出目录使用新路径。

```bash
node scripts/milestone-pack.mjs --from v13.85.0 --to v14.48.0 --out ../milestone-14-48
```

打开 `index.html` 查看升级步骤、回退限制、示例和逐条提交。`README.md` 适合交接，`ledger.json` 供自动复核。
脚本只读本地 Git，不上传文件。它将终点版本表和标签对应的包版本与主线历史交叉核对，起点不计入，补丁单列。
PR 编号只根据标准合并标题和压缩提交尾注提取，可能不全。发布前仍需单独查验 CI、镜像与各平台同步状态。

## 发行回执离线复核

在包含目标标签的完整仓库里运行。先按上面的步骤准备 ModelScope 副本和本机视频。原始回执可能含本地文件名，请放在仓库外的私有目录。

```bash
umask 077
REVIEW="$(mktemp -d)"
node scripts/release-evidence.mjs "$TAG" --mirrors="$MODEL_REPO" --media --json > "$REVIEW/audit.json"
```

当自动拉取仍在等待时，上一步可能返回 1 并写出有效 JSON。确认回执可读后，用同一轮已核验的容器、源码记录合并检查。

```bash
node scripts/platform-report.mjs --tag "$TAG" --audit "$REVIEW/audit.json" \
  --images "$IMAGES_JSON" --source "$SOURCE_JSON" --out "$REVIEW/report"
```

- `--audit` 读取原始核验结果，按标签所在的 Git 树重数文件和 MP4，核对工作流任务、视频长度与摘要、介绍页和镜像站差异。ModelScope 使用 master 内容对照和 README 模型卡映射，不要求存在副本标签。AtomGit 的 main 与当前标签分别判定。
- `--images` 接受已核验的 JSON 记录，需要 `tag`、完整提交号 `sha`、`canonical` 和数组 `registry`。每个镜像记录有 `tag`、索引 `digest`、`linux.amd64` 和 `linux.arm64` 三个带算法前缀的摘要。用 commit-完整提交号对应的镜像作基准，逐一核对无 v 的版本、sha-短提交号（前七位）、latest。
- `--source` 读取源码工作流核验记录，包含 `tag`、`sha`、`version`、`sourceRef`、`workflow`、运行地址 `url`、组件数 `runtimeComponents`、`checksums` 中源码压缩包和组件清单的 SHA-256，以及 `gitObjects` 的 tracked、archive、missing、added、different 数量。字段示例见 [回执测试](../tests/platform-report.test.mjs)。
- 缺少某类回执时省略对应参数。工具生成 `index.html` 和 `summary.json`，列出等待、缺件、失败和通过。退出码 0 表示快照全部通过，1 表示存在未通过项，2 表示输入或输出错误。只使用新目录，避免覆盖历史结果。

此报告只核对所提供快照的内部一致性。它不会访问注册表或验证回执来源，也不验证远端文件下载和页面渲染。主线或 latest 移动后应重新采集，保留原始时间和依据。
