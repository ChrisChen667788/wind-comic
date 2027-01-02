import path from 'path';
import os from 'os';
import fs from 'fs';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { nanoid } from 'nanoid';
import { DbUnavailableError, unavailableDb } from './server-misconfig';

const dataDir = path.join(/*turbopackIgnore: true*/ process.cwd(), 'data');
// 目录在 openDatabase() 里建:/app 本身不可写时 mkdir 会抛 EACCES,同样要接得住

const isTestEnv = !!process.env.VITEST || process.env.NODE_ENV === 'test';
// 测试隔离: 每个测试文件用一个"全新、独占"的随机库文件 —— 永不碰生产 qfmj.db,
// 也永不与别的连接/进程共用同一个测试库文件.
// (此前测试直接写 data/qfmj.db, 灌进上百个 @test.local 用户, 触发过 "项目全空"
//  这类非确定性 LIMIT 1 怪象; 测试库独立后彻底隔离.)
//
// 为什么不能共用单个 qfmj.test.db 再每次 unlink+重建:
//   vitest isolate:true 会"按每个测试文件"重新求值本模块, 每个文件因此新开一个
//   better-sqlite3 连接. 若所有文件共用同一路径并在每次求值时 unlink 旧文件再建,
//   就会与上一个文件"尚未释放的连接"(WAL 的 -wal/-shm 句柄) 以及 e2e 的 ws-server
//   子进程竞争同一文件, 偶发抛 "disk I/O error" / "database is locked"(全量跑概率性
//   挂, 隔离单跑必过 —— 经典共享文件竞争). 试过"重建前关上一个连接 / 每次清理其它
//   文件 / 进程内只清一次"等基于 globalThis、process.env 标记的方案, 但这些标记在
//   vitest 的文件隔离下并不可靠保留, 仍会偶发. 改成"一个文件一个独占库"后, 当前库
//   从不被别的连接/进程触碰 → 确定性干净起点.
//
//   旧库文件不在这里清理(避免删到仍被占用的文件); 由 tests/global-setup.ts 在整批
//   测试开始前、于主进程一次性清掉 data/qfmj.test.* 残留. e2e 的 ws-server 子进程通过
//   QFMJ_DB_PATH 复用本进程这一文件 (见 scripts/ws-server.mjs).
/**
 * v12.442:**构建期用一次性临时库**。
 *
 * `next build` 会起多个 worker 并行收集页面数据(本机实测 32 个),每个 worker 导入本模块
 * 都会对同一个 `data/qfmj.db` 建表 + 跑迁移(全是写操作)。arm64 镜像在 QEMU 下更慢,
 * `busy_timeout = 5000` 等不到锁就抛 `SqliteError: database is locked`,整个构建失败
 * (v12.441 的 Docker 就是这么红的;别的版本只是侥幸没撞上 —— 这是竞争,不是必现)。
 *
 * 构建期本来就不该读生产数据:页面全是 `force-dynamic`,这里只是被 import 带起来的副作用。
 * 所以给每个构建进程一个**临时目录里的独占库**:互不竞争,也不会把残留文件打进镜像。
 * 运行时两个标记都没有,照旧用 `data/qfmj.db`。
 */
const isBuildPhase = process.env.NEXT_PHASE === 'phase-production-build' || process.env.QFMJ_EPHEMERAL_DB === '1';
// 测试进程可能继承构建标记。只清理本进程实际创建的临时目录，
// 不从最终数据库路径推导清理目标，否则可能误删整个项目的 data 目录。
const buildDir = isBuildPhase && !isTestEnv
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'qfmj-build-'))
  : undefined;
const dbPath = isTestEnv
  ? path.join(dataDir, `qfmj.test.${process.pid}.${nanoid(10)}.db`)
  : buildDir
    ? path.join(buildDir, 'qfmj.build.db')
    : path.join(dataDir, 'qfmj.db');

if (buildDir) {
  process.on('exit', () => { try { fs.rmSync(buildDir, { recursive: true, force: true }); } catch { /* 系统稍后回收 */ } });
}

/**
 * v13.11:**开库 + 建表/迁移放进函数里,失败要接得住。**
 *
 * 此前这几百行在模块顶层直接执行:数据目录对进程不可写(NAS 绑定挂载属主是 1026:100,容器以 1001 运行)
 * 时 `new Database()` 抛 SQLITE_CANTOPEN,**所有 import 本模块的模块一起加载失败** —— 登录不管密码对错都 500;
 * 开了 PIPELINE_QUEUE=1 时 instrumentation 也加载失败,Next 让整站(含首页、登录页)500。
 *
 * 现在失败只在这里发生一次:打一行带原因的日志,导出一个替身 `db`(lib/server-misconfig 的 unavailableDb),
 * 谁用它谁拿到 DbUnavailableError —— 登录/注册/me 把它翻成 503 + 修法,/api/health 报 db_unavailable。
 * 不自动重试:修好权限后重启进程(迁移和 seed 都只在开机跑一次,半开的库不该被悄悄接着用)。
 */
function openDatabase(): Database.Database {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const conn = new Database(dbPath);
  try {
    initSchema(conn);
  } catch (e) {
    try { conn.close(); } catch { /* 关不掉也无所谓,反正不再用它 */ }
    throw e;
  }
  return conn;
}

let openFailure: DbUnavailableError | null = null;

const db: Database.Database = (() => {
  try {
    return openDatabase();
  } catch (e) {
    const code = (e as { code?: unknown })?.code;
    const sqliteCode = typeof code === 'string' ? code : undefined;
    const detail = e instanceof Error ? e.message : String(e);
    openFailure = new DbUnavailableError(sqliteCode, detail);
    // 日志写全(路径、运行用户)—— 这是给运维看的;对外的 503 只给原因代码和固定文案
    console.error(
      `[db] 数据库打不开(${sqliteCode ?? 'unknown'}: ${detail})—— 库文件 ${dbPath},运行用户 uid ${process.getuid?.() ?? '?'}。` +
        '登录/注册会返回 503 并提示原因;Docker 部署请把数据目录交给 1001:1001(或改用命名卷)后重启容器。',
    );
    return unavailableDb<Database.Database>(sqliteCode, detail);
  }
})();

/** 开机时数据库没打开就返回那次的错误,打开了返回 null。instrumentation 据此跳过依赖数据库的初始化。 */
export function dbUnavailable(): DbUnavailableError | null {
  return openFailure;
}

function initSchema(db: Database.Database): void {
  db.pragma('journal_mode = WAL');
  // 当多个 worker(vitest 并行 / Next.js dev 多进程) 同时写同一个 sqlite 文件时,
  // 默认会立即抛 "database is locked". 设置 busy_timeout 让写者最多阻塞等待 5s,
  // 避免假性失败.
  db.pragma('busy_timeout = 5000');

  db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    avatar_url TEXT,
    locale TEXT DEFAULT 'zh',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    cover_urls TEXT,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS cases (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    cover_url TEXT NOT NULL,
    author_name TEXT NOT NULL,
    author_avatar TEXT,
    video_url TEXT,
    metrics TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS generations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    project_id TEXT,
    prompt TEXT NOT NULL,
    style TEXT NOT NULL,
    status TEXT NOT NULL,
    result_urls TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (project_id) REFERENCES projects(id)
  );

  CREATE TABLE IF NOT EXISTS project_assets (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    type TEXT NOT NULL,
    name TEXT NOT NULL,
    data TEXT NOT NULL DEFAULT '{}',
    media_urls TEXT DEFAULT '[]',
    shot_number INTEGER,
    version INTEGER DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id)
  );

  CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    agent_role TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    thinking TEXT,
    metadata TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id)
  );

  CREATE TABLE IF NOT EXISTS character_library (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    appearance TEXT NOT NULL DEFAULT '',
    visual_tags TEXT NOT NULL DEFAULT '[]',
    image_urls TEXT NOT NULL DEFAULT '[]',
    style_keywords TEXT NOT NULL DEFAULT '',
    usage_count INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS usage_tracking (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    action_type TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    credits_used INTEGER DEFAULT 1,
    metadata TEXT DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT UNIQUE NOT NULL,
    tier_id TEXT NOT NULL DEFAULT 'free',
    status TEXT NOT NULL DEFAULT 'active',
    started_at TEXT NOT NULL,
    expires_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  -- ============ v2.0 新增表 ============

  -- 全局资产记忆库（跨项目复用角色/场景/风格/道具）
  CREATE TABLE IF NOT EXISTS global_assets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL,                           -- 'character' | 'scene' | 'style' | 'prop'
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]',              -- JSON array
    thumbnail TEXT NOT NULL DEFAULT '',
    visual_anchors TEXT NOT NULL DEFAULT '[]',    -- JSON array 3-5 个关键视觉特征
    embedding TEXT,                                -- JSON array 768 维向量 (v2.1 启用)
    metadata TEXT NOT NULL DEFAULT '{}',          -- JSON object 类型特定数据
    referenced_by_projects TEXT NOT NULL DEFAULT '[]', -- JSON array 项目 id
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
  -- ═══ v12.280:5 张**最早的核心表**补索引 ═══════════════════════════════════
  -- 病根:本文件已有 54 条 CREATE INDEX,但**全部建在后期新增的表上**
  -- (global_assets / cost_log / comments / invite_codes …);而最早落地的
  -- projects / project_assets / generations / chat_messages / character_library
  -- **一条索引都没有** —— 越老、越热的表反而越没被照顾到。
  --
  -- project_assets 是全仓最热的表:WHERE project_id = ? AND type = ? 在代码里出现 33 处,
  -- 每次都是全表 SCAN;而 GET /api/projects 的关联子查询会**逐项目行**再扫一遍。
  --
  -- 实测(300 项目 × 40 资产 = 12000 行,better-sqlite3 内存库):
  --   项目列表  28.18 ms → 0.16 ms  (**172×**)
  --   单项目取资产 0.4064 ms → 0.0120 ms (**34×**)
  --   查询计划   SCAN project_assets → SEARCH USING INDEX
  -- 索引列顺序按真实谓词来:(project_id, type) 复合索引可同时服务「只按 project_id」的查询。
  CREATE INDEX IF NOT EXISTS idx_project_assets_project_type ON project_assets(project_id, type);
  CREATE INDEX IF NOT EXISTS idx_project_assets_project_shot ON project_assets(project_id, shot_number);

  CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id);
  CREATE INDEX IF NOT EXISTS idx_projects_user_created ON projects(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_generations_user ON generations(user_id);
  CREATE INDEX IF NOT EXISTS idx_generations_project ON generations(project_id);
  CREATE INDEX IF NOT EXISTS idx_chat_messages_project ON chat_messages(project_id);
  CREATE INDEX IF NOT EXISTS idx_character_library_user ON character_library(user_id);

  CREATE INDEX IF NOT EXISTS idx_global_assets_user_type ON global_assets(user_id, type);
  CREATE INDEX IF NOT EXISTS idx_global_assets_user_name ON global_assets(user_id, name);

  -- Beta 邀请码
  CREATE TABLE IF NOT EXISTS invite_codes (
    code TEXT PRIMARY KEY,                        -- BETAX3K9P 等
    source TEXT,                                  -- 渠道追踪
    status TEXT NOT NULL DEFAULT 'unused',        -- 'unused' | 'used' | 'expired' | 'revoked'
    used_by_user_id TEXT,
    used_at TEXT,
    expires_at TEXT,
    created_by TEXT NOT NULL,                     -- 管理员 user id
    created_at TEXT NOT NULL,
    FOREIGN KEY (used_by_user_id) REFERENCES users(id)
  );
  CREATE INDEX IF NOT EXISTS idx_invite_codes_status ON invite_codes(status);
  CREATE INDEX IF NOT EXISTS idx_invite_codes_source ON invite_codes(source);

  -- Waitlist 申请
  CREATE TABLE IF NOT EXISTS waitlist (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    purpose TEXT NOT NULL DEFAULT '',
    source TEXT,
    status TEXT NOT NULL DEFAULT 'pending',       -- 'pending' | 'approved' | 'rejected'
    approved_at TEXT,
    invite_code TEXT,                             -- 审批后绑定的码
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_waitlist_status ON waitlist(status);
  CREATE INDEX IF NOT EXISTS idx_waitlist_email ON waitlist(email);

  -- 成本日志（追踪每次引擎调用成本）
  CREATE TABLE IF NOT EXISTS cost_log (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    project_id TEXT,
    engine TEXT NOT NULL,                         -- 'seedance2' | 'kling3' | ...
    resolution TEXT NOT NULL,                     -- '360p' | '480p' | '720p'
    duration_sec REAL NOT NULL DEFAULT 0,
    cost_cny REAL NOT NULL DEFAULT 0,
    metadata TEXT DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
  CREATE INDEX IF NOT EXISTS idx_cost_log_user ON cost_log(user_id);
  CREATE INDEX IF NOT EXISTS idx_cost_log_project ON cost_log(project_id);
  CREATE INDEX IF NOT EXISTS idx_cost_log_created ON cost_log(created_at);

  -- v2.17 P0.1: API 用量追踪 — 每次 API 调用结果 (成功 / 失败 / 错误码), 给监控用
  -- 不写每次调用全部 metadata (避免写放大), 只在失败时 + 错误码 != 0 时记
  CREATE TABLE IF NOT EXISTS api_usage_events (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,                       -- 'minimax' | 'midjourney' | 'openai' | 'veo' | 'kling' | 'vidu' | 'fal' | 'comfyui'
    model TEXT NOT NULL DEFAULT '',               -- 'I2V-01' | 'image-01' | 'gpt-4o' | 'kling-v1' | ...
    method TEXT NOT NULL DEFAULT '',              -- 'generateImage' | 'generateVideo' | 'chat.completions' | ...
    success INTEGER NOT NULL,                     -- 0 / 1
    status_code INTEGER,                          -- HTTP 或 业务码 (如 Minimax 1008)
    error_message TEXT,                           -- 失败时的精简错误消息 (≤200 字符)
    duration_ms INTEGER NOT NULL DEFAULT 0,       -- 端到端耗时
    project_id TEXT,                              -- 关联项目 (如有)
    user_id TEXT,                                 -- 关联用户 (如有)
    est_cost_cny REAL DEFAULT 0,                  -- 估算成本 (CNY), 仅供参考
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_api_usage_provider_created ON api_usage_events(provider, created_at);
  CREATE INDEX IF NOT EXISTS idx_api_usage_success ON api_usage_events(success, created_at);

  -- v2.17 P0.1: 配额耗尽告警 — 同一 provider 1 小时内多次"配额耗尽"或"上游饱和" → 升级为告警
  -- 用户 / 管理员能从 /api/admin/api-usage 看活跃告警, ack 后清掉
  CREATE TABLE IF NOT EXISTS api_quota_alerts (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,                       -- 同 api_usage_events.provider
    model TEXT DEFAULT '',
    alert_type TEXT NOT NULL,                     -- 'exhausted' | 'saturated' | 'rate_limited' | 'auth_failed'
    error_message TEXT,                           -- 最近一次的错误消息 (≤200 字符)
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    occurrence_count INTEGER NOT NULL DEFAULT 1,
    acknowledged_at TEXT                          -- 用户标 ack 后填
  );
  CREATE INDEX IF NOT EXISTS idx_api_quota_alerts_active ON api_quota_alerts(provider, acknowledged_at);
  CREATE INDEX IF NOT EXISTS idx_api_quota_alerts_recent ON api_quota_alerts(last_seen_at);

  -- v9.6.7 (阶段十六 T2 模板市场): 把出片好的项目沉淀成可复用模板 (画风+多参元素+节奏+一键起片预填)
  CREATE TABLE IF NOT EXISTS film_templates (
    id TEXT PRIMARY KEY,
    owner_id TEXT,                                -- 创建者 (可空: demo)
    title TEXT NOT NULL,
    style TEXT NOT NULL DEFAULT '',               -- 画风 (LOOK 预设 id/en)
    genre TEXT,
    pacing_tone TEXT,                             -- 节奏基调
    shot_count INTEGER NOT NULL DEFAULT 0,
    quality INTEGER NOT NULL DEFAULT 60,          -- 模板质量分 0-100 (源项目质量沉淀)
    elements TEXT NOT NULL DEFAULT '[]',          -- JSON: TemplateElementSummary[]
    tags TEXT NOT NULL DEFAULT '[]',              -- JSON: string[]
    payload TEXT,                                 -- JSON: 一键起片预填 (style/references/genre/pacing/lockedCharacters)
    source_project_id TEXT,
    visibility TEXT NOT NULL DEFAULT 'public',    -- 'public' | 'private'
    use_count INTEGER NOT NULL DEFAULT 0,
    rating_sum INTEGER NOT NULL DEFAULT 0,        -- v9.7.16 评分聚合(均分 = sum/count)
    rating_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_film_templates_market ON film_templates(visibility, quality);
  CREATE INDEX IF NOT EXISTS idx_film_templates_owner ON film_templates(owner_id);

  -- v9.7.16 (T2 评分/收藏): 每用户对模板的评分(去重) + 收藏
  CREATE TABLE IF NOT EXISTS template_ratings (
    template_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    rating INTEGER NOT NULL,                       -- 1-5
    created_at TEXT NOT NULL,
    PRIMARY KEY (template_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS template_favorites (
    user_id TEXT NOT NULL,
    template_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, template_id)
  );
  CREATE INDEX IF NOT EXISTS idx_template_favorites_user ON template_favorites(user_id);

  -- v10.4.1: 流水线任务表 — create-stream 改投递后,长任务脱离 HTTP 生命周期。
  -- project_id 故意不设 FK:项目行由任务自己在执行期创建(enqueue 时尚不存在)。
  -- progress_log 存 SSE 事件回放(JSON 数组,worker 截断保最近若干条)。
  CREATE TABLE IF NOT EXISTS pipeline_jobs (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL DEFAULT 'create',
    project_id TEXT NOT NULL,
    user_id TEXT,
    state TEXT NOT NULL DEFAULT 'queued',          -- queued | running | done | failed
    step TEXT NOT NULL DEFAULT '',                 -- 最近进入的阶段标记(director/writer/video/...)
    payload TEXT NOT NULL DEFAULT '{}',
    progress_log TEXT NOT NULL DEFAULT '[]',
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT '',
    heartbeat_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pipeline_jobs_state ON pipeline_jobs(state, created_at);
  CREATE INDEX IF NOT EXISTS idx_pipeline_jobs_project ON pipeline_jobs(project_id);

  -- v10.5.3: 轻量 UI 埋点(首跑引导完成率等)。user_id 可空(匿名也记),不设 FK。
  CREATE TABLE IF NOT EXISTS ui_events (
    id TEXT PRIMARY KEY,
    event TEXT NOT NULL,
    user_id TEXT,
    meta TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ui_events_event ON ui_events(event, created_at);

  -- v12.221(合规底线):声音克隆等深度合成操作的**授权同意日志**(append-only,双驱动)。
  -- 触《深度合成管理规定》第14条 / GDPR 第9条:克隆他人声音须留可追溯的授权凭证。
  -- who(user_id)/what(action)/why(purpose)/声明(owner_declaration)/from(ip)/when(created_at)。
  CREATE TABLE IF NOT EXISTS consent_log (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    action TEXT NOT NULL,
    purpose TEXT NOT NULL,
    owner_declaration TEXT NOT NULL,
    ip TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_consent_log_user ON consent_log(user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_consent_log_action ON consent_log(action, created_at);

  -- v12.227(多实例就绪):跨实例互斥锁(带 TTL)。
  -- 病根:长任务的并发防重此前用**进程内** Set(如系列导出的 inFlight),多实例下第二个实例
  -- 的 Set 是空的 → 同一系列被两个 ffmpeg 同时导出,产物互相覆盖、CPU/磁盘翻倍。
  -- 用 DB 做锁的理由:DB 本来就是多实例共享的,零新依赖;CAS 语义与 claimNextJob 一致。
  -- TTL 是防死锁的兜底 —— 持锁进程崩溃不会永久占锁,过期后自动可被抢占。
  CREATE TABLE IF NOT EXISTS resource_locks (
    key TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_resource_locks_expires ON resource_locks(expires_at);

  -- v11.0.3: 任务进度事件 append-only 表 —— 取代 pipeline_jobs.progress_log 的
  -- 读改写(非原子,多副本/PG 下有 lost update;部署文档限位 #2)。INSERT 天然原子。
  -- 排序 (at, ord):job 同一时刻只被一个 worker 认领,进程内 ord 单调递增即可全序。
  CREATE TABLE IF NOT EXISTS pipeline_job_events (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL,
    ord INTEGER NOT NULL,
    type TEXT NOT NULL,
    data TEXT NOT NULL DEFAULT '{}',
    at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pje_job ON pipeline_job_events(job_id, at, ord);

  -- v10.6.3: 模型雷达 — 扫描后采用的模型覆盖(env_key 如 OPENAI_CREATIVE_MODEL)
  CREATE TABLE IF NOT EXISTS model_overrides (
    env_key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    prev_value TEXT,
    updated_at TEXT NOT NULL
  );
  `);

  // Safe ALTER TABLE — add columns if missing
  const addColumnIfMissing = (table: string, column: string, type: string) => {
    try {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
      if (!cols.some(c => c.name === column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
      }
    } catch { /* ignore */ }
  };

  addColumnIfMissing('pipeline_jobs', 'short_job', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('pipeline_jobs', 'notice_read_at', 'TEXT');
  addColumnIfMissing('projects', 'script_data', 'TEXT');
  addColumnIfMissing('projects', 'director_notes', 'TEXT');
  addColumnIfMissing('projects', 'pipeline_state', 'TEXT');
  addColumnIfMissing('project_assets', 'confirmed', 'INTEGER DEFAULT 0');

  // v2.0 新增 projects 字段
  addColumnIfMissing('projects', 'mode', "TEXT DEFAULT 'episodic'");           // CreationMode
  addColumnIfMissing('projects', 'execution_mode', "TEXT DEFAULT 'dialogue'"); // ExecutionMode
  addColumnIfMissing('projects', 'style_id', 'TEXT');                           // 风格预设 id
  addColumnIfMissing('projects', 'aspect', "TEXT DEFAULT '16:9'");              // v10.6.0 项目级画幅(竖屏优先;旧项目默认横屏=零回归)
  addColumnIfMissing('projects', 'global_asset_ids', "TEXT DEFAULT '[]'");      // JSON array
  addColumnIfMissing('projects', 'output_config', 'TEXT');                      // JSON object
  addColumnIfMissing('projects', 'series_id', 'TEXT');
  addColumnIfMissing('projects', 'recap_review', 'TEXT');
  addColumnIfMissing('projects', 'video_migration', 'TEXT');
  // v12.181 跨集一致性传播:series 级锚点(角色图/styleBible/上集末帧),集完成写入、下集启动注入

  db.exec(`CREATE TABLE IF NOT EXISTS series_facts (
    user_id TEXT NOT NULL,
    series_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (user_id, series_id)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS series_pilots (
    user_id TEXT NOT NULL,
    series_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    attempt TEXT NOT NULL,
    decision TEXT NOT NULL,
    cohort TEXT NOT NULL,
    PRIMARY KEY (user_id, series_id)
  )`);
  // 空 project_id 表示全剧样式，其他行只存该集确认的对白颜色。
  db.exec(`CREATE TABLE IF NOT EXISTS series_caption_styles (
    user_id TEXT NOT NULL,
    series_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (user_id, series_id, project_id)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS series_looks (
    user_id TEXT NOT NULL,
    series_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (user_id, series_id)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS series_anchors (
    series_id TEXT PRIMARY KEY,
    data TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
  )`);                          // 阶段二十六 多集:系列 id(同系列各集共享角色/画风);null=单集
  addColumnIfMissing('projects', 'episode_number', 'INTEGER');                  // 集号(1 起);null=单集
  // v12.454 画布节点位置(JSON {nodeId:{x,y}});NULL = 没拖过,用默认布局
  addColumnIfMissing('projects', 'canvas_layout', 'TEXT');

  // v2.0 给 users 表加 invite_code_used 字段，用于审计哪个码引入了用户
  addColumnIfMissing('users', 'invite_code_used', 'TEXT');

  // v9.3.4 (2026-06-02): 用户月预算护栏 —— budget_cap_cny 软上限(预算目标) + budget_hard_cap_cny 硬上限(绝对线);
  // null = 不设防。生成端点经 lib/budget-enforce.assertBudget 读这两列 + 当月 cost_log 花费裁决, 到硬上限拦截。
  addColumnIfMissing('users', 'budget_cap_cny', 'REAL');
  addColumnIfMissing('users', 'budget_hard_cap_cny', 'REAL');
  // Only in-flight estimates belong here. cost_log remains the source of settled spend.
  db.exec(`CREATE TABLE IF NOT EXISTS budget_holds (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    amount_cny REAL NOT NULL,
    expires_at TEXT NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_budget_holds_user ON budget_holds(user_id, expires_at)');


  // v9.5.3 (2026-06-03): 灵感库案例加示意播放视频 video_url。
  // 示意片段引用自公开影视作品(《英雄联盟:双城之战 / Arcane》, Netflix·Riot·Fortiche),
  // 仅供个人学习与画风参考、非商业用途,版权归原作者所有 (见 public/cases/NOTICE.md)。
  addColumnIfMissing('cases', 'video_url', 'TEXT');
  // v9.7.16: 模板评分聚合(旧 film_templates 补列)
  addColumnIfMissing('film_templates', 'rating_sum', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('film_templates', 'rating_count', 'INTEGER NOT NULL DEFAULT 0');
  // 已 seed 过的库也补上示意视频 (幂等: 仅在 video_url 为空时写);标题匹配 demo 案例。
  try {
    const setCaseVideo = db.prepare(`UPDATE cases SET video_url = ? WHERE title = ? AND (video_url IS NULL OR video_url = '')`);
    setCaseVideo.run('/cases/clip-a.mp4', '霓虹回响');
    setCaseVideo.run('/cases/clip-b.mp4', '星潮旅人');
    setCaseVideo.run('/cases/clip-c.mp4', '月华藏境');
    setCaseVideo.run('/cases/clip-d.mp4', '云岚日记'); // v10.0 第 4 段(用户 6月7日 片段)
  } catch { /* 表为空或并发, 忽略 */ }

  // v2.9 (2026-04-21): 资产持久化 —— 外链/tmp URL 会过期,persistent_url 指向
  // 本机 .storage/assets/<sha256>.<ext> 的持久化副本,是兜底路径。
  // serve-file 路由优先读 persistent_url,失败时才回退到原始 media_urls。
  addColumnIfMissing('project_assets', 'persistent_url', 'TEXT');

  // v2.9: 项目级 Cameo 主角脸参考图(P0) —— 锁全片 IP
  // primary_character_ref 是用户上传的一张脸照,Director 生成主角时优先用这张,
  // 视频每个 shot 的 subject_reference 第一条都锁这张,彻底解决跨镜跳脸。
  addColumnIfMissing('projects', 'primary_character_ref', 'TEXT');

  // v2.12 (2026-04-26): 多角色锁脸 (Phase 1) —— 创作工坊前置 1-3 个主要角色
  // JSON shape: Array<{ name: string, role: string, cw: number, imageUrl: string }>
  // 沿用 primary_character_ref 兜底:Phase 1 把 lockedCharacters[0] 同步进 primary_character_ref,
  // 保证现有单角色编排链路无感知;Phase 2 再做 per-shot 角色路由。
  addColumnIfMissing('projects', 'locked_characters', "TEXT NOT NULL DEFAULT '[]'");

  // v9.0.2b (2026-05-31): 轻量项目共享链接 — 之前由 /api/projects/[id]/share 的
  // ensureShareSchema() 运行时 ALTER 热加; 现纳入规范 schema (canonical), 让 SQLite (新/旧库)
  // 与 PG export 都带上这两列, share 写路径才能走 project-repo 双驱动 (见 v9.0.2b)。
  addColumnIfMissing('projects', 'share_token', 'TEXT');
  addColumnIfMissing('projects', 'share_created_at', 'TEXT');
  // issue #2:项目的剧本语言(zh / en / ja / ko / es / fr / ru / de / pt)。创建时选的语言原来只随那一次请求走,
  // 续跑、重新合成、单镜配音、整季生成都拿不到。空 = 这一版之前建的项目,各处照旧。读写见 lib/project-language。
  addColumnIfMissing('projects', 'script_language', 'TEXT');

  // v2.12 Sprint C.2 (2026-04-26): Stripe 4 档订阅
  // subscription_tier: 'free' | 'creator' | 'pro' | 'enterprise', 默认 free
  // subscription_status: 'active' | 'past_due' | 'canceled' | 'incomplete' | null, null = 没订阅
  // stripe_customer_id: 用户的 Stripe Customer 对象 ID, 第一次 checkout 时 webhook 写入
  // 三列都 nullable, 沿用现有 users 表, 旧用户读出来等同 free / 无 stripe 关联
  addColumnIfMissing('users', 'subscription_tier', "TEXT NOT NULL DEFAULT 'free'");
  addColumnIfMissing('users', 'subscription_status', 'TEXT');
  addColumnIfMissing('users', 'stripe_customer_id', 'TEXT');

  // v4.0.1: Cameo 复用闭环 — 从别人的 IP token 导入到自己 character_library 的角色,
  // 记来源 token (出处/版税归属), 同一用户同一 token 只导一次 (dedup).
  addColumnIfMissing('character_library', 'source_token_id', 'TEXT');

  // v6.0.1: 角色资产中心 — 角色档案 (CharacterProfile JSON: 小传 + 绑定音色 +
  // 多视角设定图 prompt/图 URL). 由 lib/character-studio 生成, /api/characters/[id]/studio 落库.
  addColumnIfMissing('character_library', 'profile', 'TEXT');

  // v12.2.7 (阶段二十一 B): IP 反向同步 —— 来源 token 被撤销/更新时,把导入它的 character_library
  // 行标 stale(=1),并给行主人发通知(见 cameo-ip-repo.fanOutTokenInvalidation)。
  addColumnIfMissing('character_library', 'stale', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('character_library', 'editions', 'TEXT');
  addColumnIfMissing('character_library', 'aliases', 'TEXT');

  // v6.5: 团队工作区 — 主账号 (owner_user_id) 的积分额度分配. allocations 为成员额度 JSON 数组.
  db.exec(`CREATE TABLE IF NOT EXISTS team_allocations (
    owner_user_id TEXT PRIMARY KEY,
    pool_credits INTEGER NOT NULL DEFAULT 0,
    allocations TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL
  );`);

  // v6.4.1: 导演台单环节重跑 — 资产显式失效标记. 上游环节重跑后, 下游环节资产被 POST
  // /api/projects/[id]/rerun 置 stale=1; 重生该环节时新资产 stale=0. 兼容老数据 (默认 0).
  addColumnIfMissing('project_assets', 'stale', 'INTEGER NOT NULL DEFAULT 0');

  // v6.4.1: 重跑审计 — 每次单环节重跑记一条 (谁/哪个项目/哪个环节/失效了哪些下游/是否真派发到
  // 活跃 orchestrator). 留痕方便排查 "为什么这集突然要重生".
  db.exec(`CREATE TABLE IF NOT EXISTS pipeline_reruns (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    stage TEXT NOT NULL,
    invalidates TEXT NOT NULL DEFAULT '[]',     -- JSON StageId[]
    affected_asset_ids TEXT NOT NULL DEFAULT '[]', -- JSON string[]
    dispatched INTEGER NOT NULL DEFAULT 0,      -- 是否真派发到活跃 orchestrator
    note TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pipeline_reruns_project ON pipeline_reruns(project_id, created_at);`);

  // v6.5.1: 真·多用户成员邀请. 主账号 (owner_user_id) 生成带 token 的邀请, 被邀请的已有账号
  // 用户接受后以真实 user id 进 team_allocations 成员表. token 即邀请链接的凭证.
  db.exec(`CREATE TABLE IF NOT EXISTS team_invites (
    token TEXT PRIMARY KEY,                      -- nanoid, 邀请链接凭证
    owner_user_id TEXT NOT NULL,
    email TEXT NOT NULL,                         -- 期望接受者邮箱 (规范化小写)
    role TEXT NOT NULL DEFAULT 'member',         -- member | admin (不可邀 owner)
    allocated INTEGER NOT NULL DEFAULT 0,        -- 接受后初始额度
    status TEXT NOT NULL DEFAULT 'pending',      -- pending | accepted | revoked
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    accepted_by TEXT,                            -- 接受者真实 user id
    accepted_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_team_invites_owner ON team_invites(owner_user_id, created_at);`);

  // v2.11 #4 (2026-04-21): Writer-Editor 闭环 —— 成片后让 Editor 用 vision LLM
  // 对最终视频打 3 维分(连贯度/光影/脸相似),存进 project_quality_scores。
  // 下一次 Writer 生成台词时会读最近一次评分,对"分<70 的维度"注入针对性 cue
  // (例如 face 偏低就强化面部特征描写,lighting 偏低就注明光源)。
  // 保留历史让用户能看到"迭代了几次,每次哪项提升了"。
  db.exec(`
  CREATE TABLE IF NOT EXISTS project_quality_scores (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    /** 综合分 0-100 */
    overall_score INTEGER NOT NULL,
    /** 连贯度: 镜头 → 镜头的转场是否顺畅 */
    continuity_score INTEGER NOT NULL,
    /** 光影:整片色温/明暗是否统一,有没有跳光 */
    lighting_score INTEGER NOT NULL,
    /** 脸相似:跨镜主角脸是否还是同一个人 */
    face_score INTEGER NOT NULL,
    /** LLM 的总结叙述,给 Writer 下一轮看 */
    narrative TEXT,
    /** 采样帧 URL 数组 (JSON),留作二次分析/用户可查 */
    sample_frames TEXT,
    /** 逐维度建议(JSON {continuity:[], lighting:[], face:[]}) */
    suggestions TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id)
  );
  CREATE INDEX IF NOT EXISTS idx_project_quality_scores_project ON project_quality_scores(project_id);
  CREATE INDEX IF NOT EXISTS idx_project_quality_scores_created ON project_quality_scores(created_at);
  `);

  // v2.18 P2 (2026-05-10): 试拍记录 — 既给"今天用了几次"做 rate-limit, 又给"试拍历史"
  // UI 显示用. 不建立 user FK (使匿名/demo 用户也可记 + 未来 user 删除不级联)。
  db.exec(`
  CREATE TABLE IF NOT EXISTS preview_history (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    idea TEXT NOT NULL,                           -- 截到 ≤500 字
    style TEXT NOT NULL DEFAULT '',
    aspect TEXT NOT NULL DEFAULT '16:9',
    image_url TEXT,
    video_url TEXT,
    prompt TEXT,                                  -- 实际喂 MJ 的 prompt, ≤400 字
    elapsed_ms INTEGER DEFAULT 0,
    warnings TEXT DEFAULT '[]',                   -- JSON array
    created_at TEXT NOT NULL                      -- ISO timestamp, 也是 day 维度索引基础
  );
  CREATE INDEX IF NOT EXISTS idx_preview_history_user_created ON preview_history(user_id, created_at);
  `);

  // v2.18 P2 (2026-05-10): 模板分享 token. global_assets type='template' 的可分享外链。
  // 同一 asset 可重复生成 token (用最新的); 删 token (回收) 直接 DELETE row。
  db.exec(`
  CREATE TABLE IF NOT EXISTS template_share_tokens (
    token TEXT PRIMARY KEY,                       -- nanoid, URL-safe
    asset_id TEXT NOT NULL,                       -- → global_assets.id (type='template')
    owner_user_id TEXT NOT NULL,                  -- 谁创建的, 用来鉴权回收
    view_count INTEGER NOT NULL DEFAULT 0,        -- 公开页被查看次数
    clone_count INTEGER NOT NULL DEFAULT 0,       -- 被克隆次数
    created_at TEXT NOT NULL,
    expires_at TEXT                               -- 可空 = 永不过期
  );
  CREATE INDEX IF NOT EXISTS idx_template_share_tokens_asset ON template_share_tokens(asset_id);
  CREATE INDEX IF NOT EXISTS idx_template_share_tokens_owner ON template_share_tokens(owner_user_id);
  `);

  // v3.0 P0.1 (2026-05-16): 协作 — 评论 + @人 + 通知.
  //
  // 设计要点:
  //   - 评论 target: project / shot / scene / character / storyboard 都可 (target_type + target_id)
  //     project_id 始终冗余存一份, 方便 "拉某项目下所有 comments" 不跨表 join.
  //   - mentions JSON 存 [{userId, name}] 数组 — 解析时机: 服务端在 createComment 触发 (单源真理).
  //   - parent_id 支持简单 1 层 reply, 不做无限嵌套 (UI 体验更糟).
  //   - 通知是独立表, FK 不强制 — comment / project 删除后通知仍能显示 (体感更好).
  //   - 跨项目读取 (用户的"@我"收件箱) 走 notifications.recipient_user_id 索引, 不查 comments.
  db.exec(`
  CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,                      -- 冗余, 方便按项目筛
    target_type TEXT NOT NULL,                     -- 'project'|'shot'|'scene'|'character'|'storyboard'
    target_id TEXT NOT NULL,                       -- target_type='project' 时 = project_id; 否则 = 镜头号等
    author_user_id TEXT NOT NULL,
    author_name TEXT NOT NULL,                     -- snapshot, 用户改名后老评论仍显示当时的名
    author_avatar_url TEXT,                        -- 同上
    content TEXT NOT NULL,                         -- ≤ 2000 字, 原文(含 @user 文本占位)
    mentions TEXT DEFAULT '[]',                    -- JSON [{userId, name}]
    parent_id TEXT,                                -- 1 层 reply; null = top-level
    created_at TEXT NOT NULL,
    updated_at TEXT,                               -- null = 没编辑过
    deleted_at TEXT                                -- 软删 — 让 thread 保留 "[已删除]" 占位避免 reply 孤儿
  );
  CREATE INDEX IF NOT EXISTS idx_comments_project ON comments(project_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_comments_target ON comments(target_type, target_id);
  CREATE INDEX IF NOT EXISTS idx_comments_author ON comments(author_user_id);
  `);

  // v3.x P0.3 E.1 — 评论附件 (拖拽上传的图片 URL). 加列而不是新表 — 1:1 关系简单.
  // 兼容老数据: 没列时不报错, 后续 INSERT 都带值 (默认 '[]').
  try {
    db.exec(`ALTER TABLE comments ADD COLUMN attachments TEXT DEFAULT '[]'`);
  } catch { /* already exists */ }

  // v3.x P0.3 E.2 — 用户邮件提醒偏好 ('all'|'mentions'|'none'). 默认 mentions.
  try {
    db.exec(`ALTER TABLE users ADD COLUMN email_notify_pref TEXT DEFAULT 'mentions'`);
  } catch { /* already exists */ }

  // v3.x P0.3 E.3 — 项目级版本审批状态机.
  db.exec(`
  CREATE TABLE IF NOT EXISTS project_review_status (
    project_id TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'draft',          -- 'draft' | 'in_review' | 'approved' | 'changes_requested'
    submitted_by_user_id TEXT,
    submitted_at TEXT,
    reviewed_by_user_id TEXT,
    reviewed_at TEXT,
    review_note TEXT,                              -- 审批人留言 (approve/request changes 时填)
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_review_status_status ON project_review_status(status, updated_at);
  `);

  // v3.1 F.1 — Cinema timeline 多轨道用户编辑覆盖层.
  //   - 默认所有 BGM/字幕 segments 从 script 派生 (按 shots[].dialogue + 时长累计)
  //   - 用户在 timeline 上拖拽改时间 / 静音单段 / 切某段后, 把 override 写到这里
  //   - 渲染时: 取 script 派生默认值 + 该表 override 覆盖
  //   - track_type: 'bgm' | 'subtitle'
  //   - segment_key: 段内唯一 (字幕用 shotNumber, BGM 用 act number 或 segment idx)
  //   - 字段: muted/start_offset_sec/duration_override/custom_text (字幕改写)
  db.exec(`
  CREATE TABLE IF NOT EXISTS project_track_edits (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    track_type TEXT NOT NULL,                       -- 'bgm' | 'subtitle'
    segment_key TEXT NOT NULL,                      -- shot-N 或 bgm-act-N 等稳定 key
    muted INTEGER NOT NULL DEFAULT 0,
    start_offset_sec REAL,                          -- 相对默认 startSec 的偏移 (秒, 可负)
    duration_override_sec REAL,                     -- 覆盖默认时长 (>0 才生效)
    custom_text TEXT,                               -- subtitle 改写后的文本 (BGM 不用)
    updated_at TEXT NOT NULL,
    UNIQUE(project_id, track_type, segment_key)
  );
  CREATE INDEX IF NOT EXISTS idx_track_edits_project ON project_track_edits(project_id, track_type);
  `);

  // v3.x — 项目协作: 分享链接 + 协作者表 (复用 template_share_tokens 模式).
  //   project_share_tokens: 创建分享链接, 含 role 控权限 ('viewer'|'commenter'|'editor')
  //   project_collaborators: 用户点链接接受后写入 — 后续直接进项目页可见
  db.exec(`
  CREATE TABLE IF NOT EXISTS project_share_tokens (
    token TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'viewer',
    view_count INTEGER NOT NULL DEFAULT 0,
    accept_count INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_project_share_tokens_project ON project_share_tokens(project_id);
  CREATE INDEX IF NOT EXISTS idx_project_share_tokens_owner ON project_share_tokens(owner_user_id);

  CREATE TABLE IF NOT EXISTS project_collaborators (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'viewer',
    invited_by_user_id TEXT,
    invited_via_token TEXT,
    joined_at TEXT NOT NULL,
    UNIQUE(project_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_project_collaborators_project ON project_collaborators(project_id);
  CREATE INDEX IF NOT EXISTS idx_project_collaborators_user ON project_collaborators(user_id);
  `);

  // v12.2.5 (阶段二十一 B): 锁脸角色归一表 —— projects.locked_characters JSON blob 的索引镜像,
  // 让「哪些项目用过角色 X」从全表 JSON 扫变 idx_plc_character_name 索引查(双写,JSON 仍为读源)。
  db.exec(`
  CREATE TABLE IF NOT EXISTS project_locked_characters (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    character_name TEXT NOT NULL,
    image_url TEXT NOT NULL DEFAULT '',
    cw INTEGER NOT NULL DEFAULT 100,
    role TEXT NOT NULL DEFAULT 'lead',
    created_at TEXT NOT NULL,
    UNIQUE(project_id, character_name)
  );
  CREATE INDEX IF NOT EXISTS idx_plc_project ON project_locked_characters(project_id);
  CREATE INDEX IF NOT EXISTS idx_plc_character_name ON project_locked_characters(character_name);
  `);

  // v12.3.1 (阶段二十二): 发布记录 —— 一次「发布」动作落一行(packaged/published/scheduled),
  // 记平台 + 分享链接 + 真发布时间。dashboard 读它显示发布状态。
  db.exec(`
  CREATE TABLE IF NOT EXISTS publish_records (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'packaged',       -- packaged | published | scheduled | failed
    share_url TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    external_url TEXT,                             -- 真发布后的平台链接(v12.3.3)
    published_at TEXT,                             -- 真发布成功才写
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_publish_records_project ON publish_records(project_id, created_at);
  `);

  // v12.3.3 (阶段二十二): 定时发布 —— 到点由 worker tick 认领并经适配器发布。
  // status: pending(待发)| running(认领中)| done(已处理:真传成功或降级出包)| failed | canceled。
  db.exec(`
  CREATE TABLE IF NOT EXISTS scheduled_publishes (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    scheduled_at TEXT NOT NULL,                     -- ISO,到点触发
    status TEXT NOT NULL DEFAULT 'pending',         -- pending | running | done | failed | canceled
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    publish_record_id TEXT,                         -- 触发后产生的 publish_records.id
    created_by TEXT,                                -- 发起用户 id
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_scheduled_publishes_due ON scheduled_publishes(status, scheduled_at);
  CREATE INDEX IF NOT EXISTS idx_scheduled_publishes_project ON scheduled_publishes(project_id, created_at);
  `);

  db.exec(`
  CREATE TABLE IF NOT EXISTS job_notice_preferences (
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    enabled_at TEXT NOT NULL,
    PRIMARY KEY(user_id,kind)
  );
  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    recipient_user_id TEXT NOT NULL,
    type TEXT NOT NULL,                            -- 'mention'|'reply'|'project_invite' (v3.x)
    source_user_id TEXT NOT NULL,
    source_user_name TEXT NOT NULL,                -- snapshot
    project_id TEXT,                               -- 可空 — system 通知
    comment_id TEXT,                               -- 触发本通知的评论, 可空
    preview TEXT,                                  -- ≤ 200 字, 评论原文截断
    read_at TEXT,                                  -- null = 未读
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_user_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(recipient_user_id, read_at, created_at);
  `);

  // v3.0 P0.2 (2026-05-17): Yjs 文档持久化.
  // 每个 project 对应一个 Y.Doc, 状态以 BLOB 存. WS server 启动时 load + 在 update
  // 时 debounced 写回. update_count 给 GC 用 (每 N 次 update 做一次 full snapshot).
  db.exec(`
  CREATE TABLE IF NOT EXISTS yjs_docs (
    doc_name TEXT PRIMARY KEY,                     -- 例: 'project-<projectId>'
    state BLOB NOT NULL,                           -- Y.encodeStateAsUpdate(ydoc) 二进制
    update_count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_yjs_docs_updated ON yjs_docs(updated_at);

  -- v3.2 P4.1: plugin-chain 灰度遥测. 每次 plugin chain 调用 (primary 命中/回退,
  -- shadow 采样一致/不一致) 落一行, 让 admin 面板能看真实 success-rate diff,
  -- 决定 shadow → primary 切换时机. kind = image/video/tts, outcome 见 lib/plugin-chain-telemetry.ts.
  CREATE TABLE IF NOT EXISTS plugin_chain_events (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,                            -- 'image' | 'video' | 'tts'
    mode TEXT NOT NULL,                            -- 'primary' | 'shadow'
    outcome TEXT NOT NULL,                         -- 'primary_hit' | 'primary_fallback' | 'shadow_agree' | 'shadow_disagree'
    provider TEXT,                                 -- 命中的 provider id (有则记)
    latency_ms INTEGER,                            -- plugin chain 耗时
    error TEXT,                                    -- 失败原因 (截断 200)
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_plugin_events_created ON plugin_chain_events(created_at);
  CREATE INDEX IF NOT EXISTS idx_plugin_events_kind ON plugin_chain_events(kind, outcome);

  -- v3.4: 端到端 Vision Audit — 每镜成片关键帧对剧本的符合度评分.
  -- 一个 project × shot_number 一行 (重审 UPSERT 覆盖). 详见 lib/vision-audit.ts.
  CREATE TABLE IF NOT EXISTS shot_vision_audits (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    shot_number INTEGER NOT NULL,
    score INTEGER NOT NULL,                        -- 0-100 综合
    verdict TEXT NOT NULL,                         -- 'pass' | 'warn' | 'fail'
    scene_match INTEGER,
    action_match INTEGER,
    mood_match INTEGER,
    composition INTEGER,
    issues TEXT,                                   -- JSON string array
    reasoning TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_shot_audits_project ON shot_vision_audits(project_id, shot_number);

  -- v4.0: Cameo IP 经济 — 把 character_library 里的角色 token 化, 经授权可被其他用户复用.
  -- 一个角色可发一个 IP token (UPSERT). 详见 lib/cameo-ip.ts.
  CREATE TABLE IF NOT EXISTS character_ip_tokens (
    id TEXT PRIMARY KEY,                           -- token id (公开可分享)
    character_id TEXT NOT NULL,                    -- FK character_library.id
    owner_id TEXT NOT NULL,                        -- FK users.id
    name TEXT NOT NULL,                            -- 角色名快照
    cover_url TEXT,                                -- 封面图快照
    visibility TEXT NOT NULL DEFAULT 'private',    -- 'public' | 'unlisted' | 'private'
    license TEXT NOT NULL DEFAULT 'view',          -- 'view' | 'remix' | 'commercial'
    terms TEXT DEFAULT '',                         -- 授权条款自由文本
    royalty_cny REAL DEFAULT 0,                    -- 建议单次复用版税 (元), 0 = 免费
    status TEXT NOT NULL DEFAULT 'active',         -- 'active' | 'revoked'
    use_count INTEGER NOT NULL DEFAULT 0,          -- 累计被复用次数
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ip_tokens_owner ON character_ip_tokens(owner_id);
  CREATE INDEX IF NOT EXISTS idx_ip_tokens_visibility ON character_ip_tokens(visibility, status);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_ip_tokens_character ON character_ip_tokens(character_id);

  -- 授权记录: 非 public-remix 的 token, 复用前要 grantee 申请 + owner 批准.
  CREATE TABLE IF NOT EXISTS character_ip_grants (
    id TEXT PRIMARY KEY,
    token_id TEXT NOT NULL,                        -- FK character_ip_tokens.id
    grantee_id TEXT NOT NULL,                      -- FK users.id (申请复用的人)
    status TEXT NOT NULL DEFAULT 'pending',        -- 'pending' | 'approved' | 'revoked'
    use_count INTEGER NOT NULL DEFAULT 0,          -- 该授权下复用次数
    message TEXT DEFAULT '',                       -- 申请留言
    created_at TEXT NOT NULL,
    decided_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_ip_grants_token ON character_ip_grants(token_id, status);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_ip_grants_token_grantee ON character_ip_grants(token_id, grantee_id);

  -- v4.1: Agent 编排工作流 — 用户自定义的 agent DAG (拖拽 IDE 地基). 详见 lib/agent-workflow.ts.
  CREATE TABLE IF NOT EXISTS agent_workflows (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    graph_json TEXT NOT NULL,                      -- WorkflowGraph JSON
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_workflows_user ON agent_workflows(user_id, updated_at);

  -- v13.35: 3D 模型素材库 — 导演台用的道具 / 场景 / 角色模型, 按分类与精细度存, 跨项目复用. 详见 lib/stage-models.ts.
  CREATE TABLE IF NOT EXISTS stage_models (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    category TEXT NOT NULL,                        -- 'character' | 'scene' | 'prop'
    grade TEXT NOT NULL,                           -- 'white' 白模 | 'rough' 粗模 | 'fine' 精模
    model_group TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    prompt_en TEXT NOT NULL DEFAULT '',            -- 进提示词的英文名; 空 = 不进
    tags TEXT NOT NULL DEFAULT '[]',               -- JSON array, 搜索与「这一镜用得上」推荐用
    file_url TEXT NOT NULL,                        -- /api/serve-file?key=<内容哈希>
    file_key TEXT NOT NULL,
    thumbnail TEXT NOT NULL DEFAULT '',
    size_bytes INTEGER NOT NULL,
    triangles INTEGER NOT NULL,
    textures INTEGER NOT NULL DEFAULT 0,
    width_m REAL NOT NULL,                         -- 实际尺寸(米)
    height_m REAL NOT NULL,
    depth_m REAL NOT NULL,
    yaw_offset INTEGER NOT NULL DEFAULT 0,         -- 正面修正 0/90/180/270
    solid INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_stage_models_user_file ON stage_models(user_id, file_key);
  CREATE INDEX IF NOT EXISTS idx_stage_models_user_cat ON stage_models(user_id, category, updated_at);

  CREATE TABLE IF NOT EXISTS project_job_inbox (
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    event_version TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    handler TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL,
    PRIMARY KEY (user_id,project_id,item_id,event_version)
  );

  CREATE TABLE IF NOT EXISTS project_video_controls (
    project_id TEXT PRIMARY KEY,
    paused INTEGER NOT NULL DEFAULT 0,
    revision INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS project_video_submissions (
    id TEXT PRIMARY KEY,
    run_digest TEXT NOT NULL,
    project_id TEXT NOT NULL,
    shot_number INTEGER NOT NULL,
    provider TEXT NOT NULL,
    status TEXT NOT NULL,
    submitted_at TEXT NOT NULL,
    accepted_at TEXT,
    receipt_digest TEXT,
    updated_at TEXT NOT NULL,
    cost_evidence TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_video_pending_shot ON project_video_submissions(project_id, shot_number) WHERE status IN ('sending','accepted','uncertain');
  CREATE INDEX IF NOT EXISTS idx_video_submitted ON project_video_submissions(project_id,submitted_at);

  CREATE TABLE IF NOT EXISTS project_board_locks (
    project_id TEXT NOT NULL,
    shot_number INTEGER NOT NULL,
    fingerprint TEXT NOT NULL,
    approved TEXT NOT NULL DEFAULT '[]',
    revision INTEGER NOT NULL,
    PRIMARY KEY (project_id, shot_number)
  );

  CREATE TABLE IF NOT EXISTS project_shot_origins (
    project_id TEXT NOT NULL,
    digest TEXT NOT NULL,
    classification TEXT NOT NULL,
    revision INTEGER NOT NULL,
    PRIMARY KEY (project_id, digest)
  );

  CREATE TABLE IF NOT EXISTS project_landmark_reviews (
    project_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    created TEXT NOT NULL,
    spec TEXT NOT NULL,
    PRIMARY KEY (project_id, note_id)
  );

  CREATE TABLE IF NOT EXISTS project_itineraries (
    project_id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL,
    spec TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS project_climate_reviews (
    project_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    spec TEXT NOT NULL,
    PRIMARY KEY (project_id, revision)
  );

  CREATE TABLE IF NOT EXISTS project_citations (
    project_id TEXT NOT NULL,
    citation_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    spec TEXT NOT NULL,
    PRIMARY KEY (project_id, citation_id)
  );

  CREATE TABLE IF NOT EXISTS project_filming_permits (
    project_id TEXT NOT NULL,
    ref TEXT NOT NULL,
    revision INTEGER NOT NULL,
    spec TEXT NOT NULL,
    PRIMARY KEY (project_id, ref)
  );

  CREATE TABLE IF NOT EXISTS project_work_positions (
    project_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    membership TEXT NOT NULL,
    shot INTEGER NOT NULL,
    visited_at TEXT NOT NULL,
    PRIMARY KEY (project_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_work_positions_user ON project_work_positions(user_id, visited_at DESC);

  CREATE TABLE IF NOT EXISTS project_documentary_reviews (
    project_id TEXT NOT NULL,
    target TEXT NOT NULL,
    revision INTEGER NOT NULL,
    binding TEXT NOT NULL,
    seat TEXT NOT NULL,
    verdict TEXT NOT NULL,
    note TEXT NOT NULL,
    kind TEXT NOT NULL,
    shot INTEGER NOT NULL,
    PRIMARY KEY (project_id, target, revision)
  );

  CREATE TABLE IF NOT EXISTS project_locations (
    project_id TEXT NOT NULL,
    location_id TEXT NOT NULL,
    identity_key TEXT NOT NULL,
    revision INTEGER NOT NULL,
    spec TEXT NOT NULL,
    PRIMARY KEY (project_id, location_id),
    UNIQUE (project_id, identity_key)
  );

  CREATE TABLE IF NOT EXISTS project_brand_kits (
    project_id TEXT NOT NULL,
    kit_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    spec TEXT NOT NULL,
    PRIMARY KEY (project_id, kit_id)
  );

  CREATE TABLE IF NOT EXISTS project_asset_rights (
    project_id TEXT NOT NULL,
    ref TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    revision INTEGER NOT NULL,
    source TEXT NOT NULL,
    usage_scope TEXT NOT NULL,
    expires TEXT NOT NULL,
    PRIMARY KEY (project_id, ref)
  );

  CREATE TABLE IF NOT EXISTS project_client_versions (
    project_id TEXT NOT NULL,
    kit_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    entries TEXT NOT NULL,
    PRIMARY KEY (project_id, kit_id)
  );

  CREATE TABLE IF NOT EXISTS project_production_sources (
    project_id TEXT NOT NULL,
    kit_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    entries TEXT NOT NULL,
    PRIMARY KEY (project_id, kit_id)
  );

  CREATE TABLE IF NOT EXISTS project_fact_sheets (
    project_id TEXT NOT NULL,
    kit_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    entries TEXT NOT NULL,
    PRIMARY KEY (project_id, kit_id)
  );

  CREATE TABLE IF NOT EXISTS project_product_views (
    project_id TEXT NOT NULL,
    kit_id TEXT NOT NULL,
    slot TEXT NOT NULL,
    revision INTEGER NOT NULL,
    spec TEXT NOT NULL,
    PRIMARY KEY (project_id, kit_id, slot)
  );

  CREATE TABLE IF NOT EXISTS project_frame_notes (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    shot_number INTEGER NOT NULL,
    author_user_id TEXT NOT NULL,
    revision TEXT NOT NULL,
    snapshot TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_frame_notes_shot ON project_frame_notes(project_id, shot_number, created_at);

  CREATE TABLE IF NOT EXISTS project_screenings (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    secret_digest TEXT UNIQUE,
    scope TEXT NOT NULL,
    previews TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_screenings_project ON project_screenings(project_id, expires_at);

  CREATE TABLE IF NOT EXISTS project_media_index (
    project_id TEXT PRIMARY KEY,
    fingerprints TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS handoff_imports (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    manifest_hash TEXT NOT NULL,
    files_json TEXT NOT NULL,
    project_id TEXT,
    lease TEXT,
    lease_until TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_handoff_imports_updated ON handoff_imports(updated_at);
  CREATE INDEX IF NOT EXISTS idx_handoff_imports_owner ON handoff_imports(user_id, updated_at);

  CREATE TABLE IF NOT EXISTS stage_model_credit_events (
    job_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    basis TEXT NOT NULL,
    credits REAL NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_stage_model_credit_events_user ON stage_model_credit_events(user_id, created_at);

  -- v13.36: 用 Tripo 生成模型的任务. 任务号先落库再轮询: 关了页面、重启了服务, 已经付过钱的结果都还领得回来.
  CREATE TABLE IF NOT EXISTS stage_model_jobs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    request_key TEXT NOT NULL,                     -- 描述 + 分类 + 精细度 + 参考图 的哈希
    task_id TEXT NOT NULL DEFAULT '',              -- Tripo 任务号; 提交前为空
    status TEXT NOT NULL,                          -- submitting | running | saving | done | failed
    progress INTEGER NOT NULL DEFAULT 0,
    category TEXT NOT NULL,
    grade TEXT NOT NULL,
    prompt TEXT NOT NULL,
    credits REAL NOT NULL DEFAULT 0,               -- 提交时的预计; 完成后改成实扣
    billed INTEGER NOT NULL DEFAULT 0,             -- 已记进 cost_log (Tripo 说完成就算花了钱, 与入没入库无关)
    model_id TEXT,
    file_url TEXT,                                 -- 成品入不了库时的原文件
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  -- 同一个请求同时只能有一个在跑: 连点两下、开两个标签页都不会付两次钱
  CREATE UNIQUE INDEX IF NOT EXISTS idx_stage_model_jobs_active ON stage_model_jobs(user_id, request_key) WHERE status IN ('submitting', 'running', 'saving');
  CREATE INDEX IF NOT EXISTS idx_stage_model_jobs_user ON stage_model_jobs(user_id, created_at);
  `);
  addColumnIfMissing('project_video_submissions', 'cost_evidence', 'TEXT');
  addColumnIfMissing('project_video_submissions', 'result_digest', 'TEXT');
  addColumnIfMissing('project_video_submissions', 'estimate_cny', 'REAL');
  addColumnIfMissing('project_video_submissions', 'cancellation', 'TEXT');
  addColumnIfMissing('project_frame_notes', 'review_revision', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('project_frame_notes', 'review_state', "TEXT NOT NULL DEFAULT 'open'");
  addColumnIfMissing('project_frame_notes', 'review_data', 'TEXT');
  addColumnIfMissing('project_review_status', 'film_receipt', 'TEXT');
  addColumnIfMissing('project_review_status', 'tracks_round', 'TEXT');
  addColumnIfMissing('project_review_status', 'track_art', 'TEXT');
  addColumnIfMissing('project_review_status', 'track_sound', 'TEXT');
  addColumnIfMissing('project_review_status', 'track_direction', 'TEXT');
  addColumnIfMissing('project_assets', 'video_transfer', 'TEXT');
  addColumnIfMissing('stage_models', 'model_group', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('stage_model_jobs', 'desktop_mode', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('stage_model_jobs', 'credit_channel', "TEXT NOT NULL DEFAULT 'api'");
  addColumnIfMissing('stage_model_jobs', 'studio_quote', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('stage_model_jobs', 'estimated', 'INTEGER NOT NULL DEFAULT 0');
}

export const now = () => new Date().toISOString();

// Placeholder SVG generator for server-side seed data
function seedSvg(w: number, h: number, c1: string, c2: string, label: string): string {
  const id = label.replace(/\s/g, '');
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><linearGradient id="g${id}" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g${id})"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="rgba(255,255,255,0.6)" font-family="system-ui" font-size="${Math.min(w, h) * 0.08}">${label}</text></svg>`)}`;
}

const AVATAR = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" rx="40" fill="#2d1b69"/><circle cx="40" cy="30" r="14" fill="rgba(255,255,255,0.3)"/><ellipse cx="40" cy="68" rx="22" ry="18" fill="rgba(255,255,255,0.2)"/></svg>`)}`;

export function seed() {
  if (openFailure) return; // 库没打开:替身会在第一句就抛,别让下面的 catch 打出「已 seed 过」这种误导日志
  try {
    const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
    if (userCount.count > 0) return;

    const run = db.transaction(() => {
      const c = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
      if (c.count > 0) return; // 已有库:demo 密码轮换走 ensureDemoPasswordRotated(双驱动 repo,login 同源)

      // v12.171(安全):demo 账号可用 SEED_DEMO_USER=0 整体关闭(公网部署建议关);
      // 密码从 DEMO_PASSWORD env 读 —— 仓库零明文凭据;未设置时生成随机密码，日志只提示设置方式。
      if (process.env.SEED_DEMO_USER === '0') return;
      const demoPassword = process.env.DEMO_PASSWORD || (() => {
        if (!isTestEnv && !isBuildPhase) console.warn('[seed] 未设置 DEMO_PASSWORD，需配置后重启才能使用演示账号');
        return nanoid(32);
      })();
      const passwordHash = bcrypt.hashSync(demoPassword, 10);
      const demoUserId = nanoid();
      // demo 账号凭据默认给普通 member 角色,避免公网部署时
      // 把 admin 接口(/api/admin/*、waitlist 管理、完整用量统计)暴露给任何人。
      // 本地若需 admin 调试:启动时设 DEMO_ADMIN=1。
      // v12.236(第三轮对抗复检):原写法只看 DEMO_ADMIN==='1' —— 开发者本地调完忘了还原、
      // 或部署时把整份 env 拷到生产,demo 账号就直接是 admin(而 /api/admin/* 只查 role)。
      // 「配错就等于不设防」的开关必须在生产强制失效,同 v12.222 对 PLAN_GATE_DISABLED 的处理。
      const wantAdmin = process.env.DEMO_ADMIN === '1';
      const isProd = process.env.NODE_ENV === 'production';
      if (wantAdmin && isProd) {
        console.warn('[db] ⚠️ 生产环境忽略 DEMO_ADMIN=1 —— demo 账号一律 member,拒绝把 admin 接口交给公开凭据');
      }
      const demoRole = wantAdmin && !isProd ? 'admin' : 'member';

      db.prepare(`INSERT INTO users (id, email, password_hash, name, role, avatar_url, locale, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
        demoUserId, 'demo@qfmanju.ai', passwordHash, '青枫漫剧 Demo', demoRole, AVATAR, 'zh', now()
      );

      const projectStmt = db.prepare(`INSERT INTO projects (id, user_id, title, description, cover_urls, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
      const demoProjects = [
        { title: '灵眸·短篇漫剧', description: '以中国山水为灵感的 60 秒动画试验。', covers: [seedSvg(300, 180, '#4c1d95', '#ec4899', '灵眸'), seedSvg(300, 180, '#6b21a8', '#f472b6', '灵眸2')], status: 'active' },
        { title: '都市镜像', description: '赛博霓虹风格的角色片段合集。', covers: [seedSvg(300, 180, '#0e7490', '#f472b6', '都市镜像')], status: 'draft' },
        { title: '风起青枫', description: '多镜头分镜与氛围光影测试。', covers: [seedSvg(300, 180, '#1e3a5f', '#4de0c2', '风起青枫'), seedSvg(300, 180, '#0f172a', '#ef319f', '风起2')], status: 'completed' },
      ];
      for (const p of demoProjects) {
        projectStmt.run(nanoid(), demoUserId, p.title, p.description, JSON.stringify(p.covers), p.status, now(), now());
      }

      const caseStmt = db.prepare(`INSERT INTO cases (id, title, category, cover_url, author_name, author_avatar, video_url, metrics, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      // video 为示意播放片段(引用自公开影视《双城之战》, 仅供学习/画风参考, 非商用; 见 public/cases/NOTICE.md)
      const demoCases: { title: string; category: string; cover: string; author: string; video?: string }[] = [
        { title: '月华藏境', category: '东方幻想', cover: seedSvg(400, 300, '#312e81', '#f9a8d4', '月华藏境'), author: '青枫漫剧 Studio', video: '/cases/clip-c.mp4' },
        { title: '霓虹回响', category: '赛博都市', cover: seedSvg(400, 300, '#0c4a6e', '#ef319f', '霓虹回响'), author: 'QingFeng Lab', video: '/cases/clip-a.mp4' },
        { title: '星潮旅人', category: '科幻冒险', cover: seedSvg(400, 300, '#1e1b4b', '#4de0c2', '星潮旅人'), author: '青枫漫剧 Studio', video: '/cases/clip-b.mp4' },
        { title: '云岚日记', category: '治愈日常', cover: seedSvg(400, 300, '#064e3b', '#a78bfa', '云岚日记'), author: 'QingFeng Lab', video: '/cases/clip-d.mp4' },
      ];
      for (const c of demoCases) {
        caseStmt.run(nanoid(), c.title, c.category, c.cover, c.author, AVATAR, c.video || null, JSON.stringify({ likes: Math.floor(Math.random() * 1000) + 200, views: Math.floor(Math.random() * 5000) + 800 }), now());
      }

      db.prepare(`INSERT INTO generations (id, user_id, project_id, prompt, style, status, result_urls, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
        nanoid(), demoUserId, null, '晨雾森林中的少女，柔焦，轻电影感', 'Poetic Mist', 'completed',
        JSON.stringify([seedSvg(600, 400, '#1a1035', '#6b21a8', '晨雾森林')]), now()
      );
    });

    run();
  } catch (e) {
    console.log('Seed skipped (already seeded or concurrent)');
  }
}

const usingPg = ['pg', 'postgres'].includes((process.env.DB_DRIVER || '').toLowerCase());
if (!usingPg) seed();

// v12.171:demo 密码与 DEMO_PASSWORD 幂等同步 —— 必须走 user-repo(DbDriver 双驱动,
// 与 login 的 findUserByEmail 同源);此前写 better-sqlite3 直连,登录读另一驱动轮换不生效。
export async function ensureDemoPasswordRotated(): Promise<void> {
  if (!process.env.DEMO_PASSWORD || openFailure) return;
  try {
    const { findUserByEmail, updateUserPassword } = await import('./repos/user-repo');
    const demo = await findUserByEmail('demo@qfmanju.ai');
    if (demo && !bcrypt.compareSync(process.env.DEMO_PASSWORD, demo.password_hash)) {
      await updateUserPassword(demo.id, bcrypt.hashSync(process.env.DEMO_PASSWORD, 10));
      console.log('[seed] demo 密码已按 DEMO_PASSWORD 轮换(双驱动)');
    }
  } catch (e) { console.warn('[seed] demo 密码轮换失败:', e instanceof Error ? e.message.slice(0, 60) : e); }
}
if (!usingPg) void ensureDemoPasswordRotated();

// dbPath 导出供 e2e 测试把"本进程实际使用的库文件"路径透传给 ws-server 子进程
// (QFMJ_DB_PATH), 让子进程与测试进程读写同一个库. 生产环境即 data/qfmj.db.
export { db, dbPath };
