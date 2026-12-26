# SQLite → Postgres 迁移 Runbook (v4.2)

> 现状: 全站用 `better-sqlite3` (同步 API), `data/qfmj.db` 单文件. 并发写偶发
> `database is locked` (靠 `busy_timeout=5000` + 测试 `retry:1` 兜). 上量后必须迁 PG.
>
> v4.2 交付的是**迁移路径地基** (方言转换 + schema 导出, 全部带单测), 不是一键
> cutover —— cutover 的真正工作量在把 ~250 处同步 `db.prepare().get()` 改成 PG 异步.

## 难点: 同步 vs 异步

`better-sqlite3` 是同步的 (`db.prepare(sql).get()` 直接返结果). `pg` / `postgres.js`
是异步的 (`await client.query(...)`). 这是迁移最大的工作量 —— 不是搬数据, 是把
全站调用点改成 `await`. 三种策略:

| 策略 | 说明 | 取舍 |
|---|---|---|
| A. 全量异步化 | 所有 `db.xxx()` → `await dbAsync.xxx()`, 调用链一路加 async | 最干净, 工作量最大 (~250 点) |
| B. 同步桥接 | 用 `pg` 同步包装 (如 worker thread + Atomics) 保持同步签名 | 风险高, 性能差, 不推荐 |
| C. 双写过渡 | 新表走 PG, 老表留 SQLite, 逐表迁 | 复杂度高但可灰度 |

推荐 **A**, 分模块 PR 推进 (auth → projects → assets → 协作 → v3/v4 新表).

## v4.2 已提供的工具 (lib/, 带单测)

### `lib/db-dialect.ts`
- `sqliteParamsToPg(sql)` — `?` 占位符 → `$1,$2,...` (跳过字符串字面量里的 `?`)
- `translateDDL(ddl)` — 建表语句翻译: `BLOB→BYTEA`, `DATETIME→TEXT`,
  `INTEGER PRIMARY KEY AUTOINCREMENT→BIGSERIAL`, 反引号→双引号
- `translateUpsert(sql, conflictCols)` — `INSERT OR REPLACE`→`ON CONFLICT DO UPDATE`
- `isSqliteOnlyStatement(sql)` — 标记 PRAGMA/VACUUM 等迁移时跳过

### `lib/db-schema-export.ts`
- `exportPostgresSchema()` — 读活 SQLite schema, 输出 PG 兼容建表脚本
- `listUserTables()` — 列出所有用户表 (数据搬迁按表遍历)

## Cutover 步骤 (建议)

1. **起 PG**: `docker run -e POSTGRES_PASSWORD=... -p 5432:5432 postgres:16`
2. **建 schema**: 在 server 端跑 `exportPostgresSchema()` 拿 DDL → 在 PG 执行
   ```ts
   import { exportPostgresSchema } from '@/lib/db-schema-export';
   console.log(exportPostgresSchema()); // 复制到 psql 执行
   ```
3. **搬数据**: 对 `listUserTables()` 每张表 `SELECT *` from SQLite → 批量 `INSERT`
   到 PG (列名一致, 时间戳都是 ISO TEXT 无需转换)
4. **加 DB 抽象层**: 引入 `lib/db-driver.ts` 接口, 让 SQLite/PG 两实现并存,
   `DB_DRIVER=pg` env 切换
5. **逐模块异步化**: 按策略 A, 一个 PR 一个领域改 `await`, 配套测试
6. **灰度**: 先内部环境 `DB_DRIVER=pg`, 观察一周, 再切生产
7. **退路**: 出问题 `DB_DRIVER=sqlite` 回滚 (保留 SQLite 实现到下个大版本)

## 注意事项

- **时间戳**: 现全是 ISO 字符串存 TEXT. PG 上保持 TEXT 最省事; 真要 `timestamptz`
  需配套改所有读写 (不建议首轮做)
- **布尔**: SQLite 用 0/1 (INTEGER). PG 有原生 `boolean` —— 首轮保持 INTEGER 列,
  代码不动; 后续再优化
- **`yjs_docs.state` BLOB** → PG `BYTEA`, 读写需 Buffer 适配 (y-websocket persistence)
- **并发**: 迁 PG 后 `database is locked` 根治, 可去掉 `vitest.config` 的 `retry:1`
  和 `busy_timeout` 依赖

## v6.6 — 一键本地验证 (已在 Docker PG 跑通)

三条命令把"全量切换"从纸面验到可运行 (本地 Docker Postgres):

```bash
# 1) 起一个本地 PG (端口按需改, 这里用 5434 避让常见占用)
docker run --name wind-pg -e POSTGRES_PASSWORD=pw -e POSTGRES_DB=wind -p 5434:5432 -d postgres:16

# 2) bootstrap 全量 schema 到 PG (从活 SQLite 导出 apply-ready DDL → 写 db/schema.pg.sql → 顺序执行)
DATABASE_URL=postgres://postgres:pw@localhost:5434/wind npm run pg:migrate

# 3) async repo 真连 PG 往返 (user/project/transaction 全经 PgDriver)
DB_DRIVER=pg DATABASE_URL=postgres://postgres:pw@localhost:5434/wind npm run pg:verify
```

- `npm run pg:smoke` — 裸 SQL 冒烟 (连接/建表/参数化/UPSERT/DELETE), 已通过
- `npm run pg:migrate` — `exportPostgresSchema({ applyReady: true })` 产出**去 FK 约束**
  (SQLite 未开 PRAGMA foreign_keys, FK 本不强制 → 去掉免按依赖排序) + **去行注释**
  (有的注释含 `;` 会坑分号切语句) + **补 `IF NOT EXISTS`** (sqlite_master 丢了它 → 幂等),
  顺序 apply; **幂等可重复跑**。生成的 `db/schema.pg.sql` 一并入库供 review
- **v12.457 起 `pg:migrate` 也能升级老部署**:此前只有 `CREATE TABLE IF NOT EXISTS`,表已存在就 no-op,
  所以用 `addColumnIfMissing`(SQLite 专有)后加的列永远到不了已在跑的 PG(v12.454 的 `canvas_layout` 就是)。
  现在的顺序是 **建表 → `ALTER TABLE … ADD COLUMN IF NOT EXISTS` 补列 → 索引等其余对象**(`buildPgMigrationDdl`)。
  补列时:没默认值的 `NOT NULL` 不带(老表已有行会让 ALTER 失败)、主键不补;列名必须是小写普通标识符
  (补列加了双引号,驼峰名会在 PG 里补出另一列 —— 测试守着)。需要 PostgreSQL 9.6+。
  **真 PG 实测**(postgres:16):按旧行为只建表 → 删掉全部 31 个后加的列、插一行老数据 → 新 `pg:migrate` 连跑两遍:
  479 条 DDL 全部成功,31 列 0 缺失,老行保留,带默认值的新列在老行上填了默认值;空库全新部署同样两遍通过。
- `npm run pg:verify` — `DB_DRIVER=pg` 下跑 `user-repo` / `project-repo` 的
  create/get/list/update + `DbDriver.transaction`, 证业务层 (非裸 SQL) 在 PG 工作
- **bigint 坑已修**: `pg` 默认把 `int8`/`BIGSERIAL`/`COUNT(*)` 解析成 string,
  `PgDriver` 统一 `setTypeParser(20, Number)` → 与 SQLite 的 number 行为一致
  (一处修, `countUsers` / `countProjectAssets` 等全部受益)

实测: 清库后 `pg:migrate` 应用 **74 条 DDL → 33 张表**, 再跑一次仍 OK (幂等);
`pg:verify` 三组断言全绿。剩下的仅是**生产 PG 实例 + 数据搬迁** (按上面"搬数据"一节),
代码侧已就绪。

### 临时库路由回归

`npm run pg:test-routes` 只使用 `PG_TEST_URL` 指定的本机测试库，库名须以 `_test` 结尾。请使用单独的测试账号和空测试库，允许该账号创建 schema。脚本在随机 schema 中连续迁移两次，验证账号、用量、项目、资产、导出、队列认领、审核、邀请和撤权。结束时删除本次创建的 schema。进程被强制中断后请核对测试库内是否留有 `wc_test_` 前缀的 schema。不要将生产连接或凭据写入仓库。

### 从旧版升级的隔离演练

在包含 v13.35.0 历史提交的本地克隆里安装依赖。以下两项检查只用合成数据。

- 执行 `node scripts/test-db-upgrade.cjs`。脚本在临时目录初始化旧版 SQLite，写入测试用户、项目、成本与白模，备份后执行升级、重复启动、还原备份再升级，并逐次检查数据和数据库完整性。结束时移除该临时目录。
- 按上节设置专用的本机测试库后，执行 `npm run pg:test-routes -- --upgrade`。脚本在随机 schema 中载入旧版 PostgreSQL 结构，执行两遍当前迁移，核对历史记录且确认有账号的库不会新增演示账号。随后清除合成记录，再做登录、预算并发、建模结算和项目路由回归。脚本退出时删除自己的测试 schema。

升级前仍需另行备份实际数据库和素材，按本地版本演练恢复。以上检查不复制用户文件，也不连接实际业务库。

### PostgreSQL 演示制作验收

可以在单独的临时检出目录完成 `npm ci`、`npm run build` 后，按前文设置本机测试专库并执行 `npm run pg:test-routes -- --production`。此模式使用临时账号、模拟引擎和随机测试凭据，在回环地址启动生产构建。它会在本地写出测试素材，运行结束后可移除该临时检出目录。请勿在带真实数据或密钥的部署目录执行。

检查覆盖登录、创作进度、剧本与分镜、视频与成片资产、重新打开项目、读取 MP4 和本地用量。预加载脚本检查该 Node 服务进程的 TCP 连接尝试，阻止连接非本机主机。此项不覆盖独立子进程或第三方账单，不能代替计费服务的真实验收。
