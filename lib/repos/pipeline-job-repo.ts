/**
 * v10.4.1 — pipeline_jobs 任务仓库(async,双驱动)。
 *
 * 流水线任务的全生命周期:enqueue(queued)→ claim(running,attempts+1)→
 * done / failed(attempts 耗尽)/ 重新 queued(可重试失败)。
 * progress_log 存 SSE 事件用于回放(截断保最近 MAX_LOG 条);step 记最近阶段标记
 * (v10.4.2 幂等续跑消费)。单进程 worker 假设(与 event-bus 同款取舍,多实例待 Redis)。
 */
import { nanoid } from 'nanoid';
import { getDbDriver, type DbExecutor } from '../db-driver';

import { ACCOUNT_LIMIT, AGE_LIMIT_MS, queueReason, shortJob } from '../queue-policy';
import { jobRecovery } from '../job-recovery';

export type PipelineJobState = 'queued' | 'running' | 'done' | 'failed';

export interface PipelineJobRow {
  id: string;
  type: string;
  projectId: string;
  userId: string | null;
  state: PipelineJobState;
  step: string;
  payload: any;
  attempts: number;
  lastError: string;
  queueReason?: string;
  heartbeatAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProgressEvent {
  type: string;
  data: unknown;
  at: string;
}

const MAX_LOG = 400;     // 回放日志上限(条)
const MAX_ATTEMPTS = 3;  // 重试上限,耗尽 → failed(v10.4.2 升级为死信 UI)

const nowIso = () => new Date().toISOString();

function rowToJob(r: any): PipelineJobRow {
  let payload: any = {};
  try { payload = r.payload ? JSON.parse(r.payload) : {}; } catch { /* ignore */ }
  return {
    id: r.id, type: r.type, projectId: r.project_id, userId: r.user_id ?? null,
    state: r.state, step: r.step ?? '', payload,
    ...(r.state==='queued' && r.hold !== undefined && { queueReason: queueReason(r) }),
    attempts: Number(r.attempts) || 0, lastError: r.last_error ?? '',
    heartbeatAt: r.heartbeat_at ?? '', createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

export async function enqueuePipelineJob(input: {
  type: string;
  projectId: string;
  userId?: string | null;
  payload: unknown;
}): Promise<PipelineJobRow> {
  const id = 'pj_' + nanoid(12);
  const t = nowIso();
  await getDbDriver().run(
    `INSERT INTO pipeline_jobs (id, type, project_id, user_id, state, step, payload, progress_log, attempts, last_error, heartbeat_at, created_at, updated_at, short_job)
     VALUES (?, ?, ?, ?, 'queued', '', ?, '[]', 0, '', '', ?, ?, ?)`,
    [id, input.type, input.projectId, input.userId ?? null, JSON.stringify(input.payload ?? {}), t, t, shortJob(input.type, input.payload) ? 1 : 0],
  );
  return (await getPipelineJob(id))!;
}

// Queue entries can outlive project membership. Recheck the current owner or
// editing grant on user-facing reads and on the actual retry, including legacy rows.
export const currentJobAccess = ` AND EXISTS (
  SELECT 1 FROM projects p WHERE p.id = pipeline_jobs.project_id AND
    (p.user_id=pipeline_jobs.user_id OR EXISTS (
      SELECT 1 FROM project_collaborators c WHERE c.project_id=p.id
        AND c.user_id=pipeline_jobs.user_id AND c.role='editor'
    ))
)`;

export async function getPipelineJob(id: string, reader?: string, db: DbExecutor = getDbDriver()): Promise<PipelineJobRow | null> {
  const r = await db.get<any>('SELECT * FROM pipeline_jobs WHERE id = ?' + (reader === undefined ? '' : ' AND user_id=?' + currentJobAccess),
    reader === undefined ? [id] : [id, reader]);
  return r ? rowToJob(r) : null;
}

/** 最近一条该项目的任务(项目页/重连场景查询入口)。 */
export async function getLatestJobByProject(projectId: string): Promise<PipelineJobRow | null> {
  const r = await getDbDriver().get<any>(
    'SELECT * FROM pipeline_jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT 1',
    [projectId],
  );
  return r ? rowToJob(r) : null;
}

// Keep candidate selection, the guarded UPDATE and the owner's explanation
// on the same predicates. Never return another account's position or load.
function queueHold(alias: 'j' | 'pipeline_jobs') {
  return `CASE
    WHEN ${alias}.type='create' AND ${alias}.attempts>0 AND EXISTS (
      SELECT 1 FROM project_video_submissions v WHERE v.project_id=${alias}.project_id
        AND v.status IN ('sending','accepted','uncertain')) THEN 'receipt'
    WHEN ${alias}.type='create' AND EXISTS (
      SELECT 1 FROM project_video_controls c WHERE c.project_id=${alias}.project_id AND c.paused=1) THEN 'paused'
    WHEN ${alias}.type='create' AND EXISTS (
      SELECT 1 FROM pipeline_jobs busy WHERE busy.user_id=${alias}.user_id
        AND busy.type='create' AND busy.state='running') THEN 'creator'
    WHEN ${running(alias)} >= ${ACCOUNT_LIMIT} THEN 'full'
    ELSE '' END`;
}
function running(alias: 'j' | 'pipeline_jobs') {
  return `(SELECT COUNT(*) FROM pipeline_jobs active WHERE active.state='running' AND active.user_id=${alias}.user_id)`;
}

export async function claimNextJob(): Promise<PipelineJobRow | null> {
  const drv = getDbDriver();
  const eligible = '(' + queueHold('j') + ")=''";
  const cand = await drv.get<{ id: string; user_id: string | null }>(
    `SELECT j.id, j.user_id FROM pipeline_jobs j
     WHERE j.state = 'queued' AND ${eligible}
     ORDER BY ${running('j')},
       CASE WHEN j.created_at<=? THEN 0 WHEN j.short_job=1 THEN 1 ELSE 2 END,
       j.created_at, j.id LIMIT 1`,
    [new Date(Date.now() - AGE_LIMIT_MS).toISOString()],
  );
  if (!cand) return null;
  const claimed = await drv.transaction(async tx => {
    // PG 以账号为粒度互斥，锁只持有到认领事务提交。SQLite 单写者在 UPDATE 时复核。
    if (drv.dialect === 'postgres' && cand.user_id !== null) {
      await tx.get('SELECT pg_advisory_xact_lock(7824, hashtext(?))', [cand.user_id]);
    }
    const t = nowIso();
    const result = await tx.run(
      `UPDATE pipeline_jobs AS j SET state = 'running', notice_read_at=NULL, step = CASE WHEN step IN ('video-paused','video-review') THEN 'video' ELSE step END, attempts = attempts + 1, heartbeat_at = ?, updated_at = ?
       WHERE j.id = ? AND j.state = 'queued' AND ${eligible}`,
      [t, t, cand.id],
    );
    // Read the attempt inside the claiming transaction so a late caller
    // cannot accidentally inherit a subsequent worker's lease.
    return result.changes > 0 ? getPipelineJob(cand.id, undefined, tx) : null;
  });
  return claimed;
}

// Keep the original job identity, receipt scope and attempts so the next claim
// resumes from saved assets. A stale worker must not requeue a newer claim.
export async function parkVideoJob(id: string, attempt: number): Promise<boolean> {
  const result = await getDbDriver().run(
    `UPDATE pipeline_jobs SET state='queued', step='video-paused', updated_at=?
     WHERE id=? AND attempts=? AND type='create' AND state='running'`,
    [nowIso(), id, attempt],
  );
  return result.changes === 1;
}

function fence(attempt?: number) {
  return attempt === undefined
    ? { sql: '', args: [] }
    : { sql: " AND state='running' AND attempts=?", args: [attempt] };
}
export async function heartbeatJob(id: string, attempt?: number) {
  const t = nowIso();
  const guard = fence(attempt);
  const write = await getDbDriver().run('UPDATE pipeline_jobs SET heartbeat_at = ?, updated_at = ? WHERE id = ?' + guard.sql, [t, t, id, ...guard.args]);
  return write.changes === 1;
}

export async function setJobStep(id: string, step: string, attempt?: number): Promise<void> {
  const guard = fence(attempt);
  await getDbDriver().run("UPDATE pipeline_jobs SET step = ?, updated_at = ? WHERE id = ? AND step <> 'video-paused'" + guard.sql, [String(step).slice(0, 60), nowIso(), id, ...guard.args]);
}

// v11.0.3: 进程内事件序号 —— job 同一时刻只被一个 worker 认领(claim 乐观锁),
// 故 (at, ord) 在该 job 的事件流上是全序;跨进程接力(requeue 后换 worker)由 at 区分。
let eventOrd = 0;

/**
 * 追加进度事件 —— v11.0.3 改 append-only INSERT(pipeline_job_events 表)。
 * 旧实现是 progress_log 列的 SELECT→parse→push→UPDATE 读改写:多副本/PG 下
 * 有 lost update,且 JSON 越长写放大越狠(O(n²),部署文档限位 #2)。
 * INSERT 天然原子,无需调用方串行(worker 的 promise 链仅保「落库完再标完成」)。
 */
export async function appendJobProgress(id: string, ev: { type: string; data: unknown }, attempt?: number): Promise<void> {
  const guard = fence(attempt);
  const source = attempt === undefined ? '' : ' FROM pipeline_jobs WHERE id=?' + guard.sql;
  await getDbDriver().run(
    `INSERT INTO pipeline_job_events (id, job_id, ord, type, data, at) SELECT ?, ?, ?, ?, ?, ?` + source,
    ['pje_' + nanoid(10), id, ++eventOrd, ev.type, JSON.stringify(ev.data ?? {}), nowIso(), ...(attempt === undefined ? [] : [id, ...guard.args])],
  );
}

/** 回放(最近 MAX_LOG 条,升序)。空结果回退旧 progress_log 列(历史任务兼容)。 */
export async function getJobProgressLog(id: string): Promise<ProgressEvent[]> {
  const drv = getDbDriver();
  const rows = await drv.query<any>(
    `SELECT type, data, at FROM pipeline_job_events WHERE job_id = ? ORDER BY at DESC, ord DESC LIMIT ${MAX_LOG}`,
    [id],
  );
  if (rows.length > 0) {
    return rows.reverse().map((r) => {
      let data: unknown = {};
      try { data = r.data ? JSON.parse(r.data) : {}; } catch { /* ignore */ }
      return { type: r.type, data, at: r.at };
    });
  }
  // 历史任务:v11.0.3 之前的进度存 progress_log 列
  const r = await drv.get<any>('SELECT progress_log FROM pipeline_jobs WHERE id = ?', [id]);
  if (!r) return [];
  try { return r.progress_log ? JSON.parse(r.progress_log) : []; } catch { return []; }
}

export async function completeJob(id: string, attempt?: number): Promise<boolean> {
  const guard = fence(attempt);
  const write = await getDbDriver().run(`UPDATE pipeline_jobs SET state = 'done', updated_at = ? WHERE id = ?` + guard.sql, [nowIso(), id, ...guard.args]);
  return write.changes === 1;
}

/**
 * 失败处理:attempts 未耗尽 → 重新 queued(下个 tick 重试);
 * 耗尽 → failed 落 last_error(死信)。返回最终 state。
 */
export async function failJob(id: string, error: string, opts?: { terminal?: boolean; attempt?: number }): Promise<PipelineJobState | 'superseded'> {
  const job = await getPipelineJob(id);
  if (!job) return opts?.attempt === undefined ? 'failed' : 'superseded';
  // v12.455:流水线明确说「这是终态」(error 事件带 terminal:true,如节奏门禁拦下)时直接失败,
  // 不再拿同一份输入把剩余的重试次数白跑完。
  const terminal = opts?.terminal === true || job.attempts >= MAX_ATTEMPTS;
  const state: PipelineJobState = terminal ? 'failed' : 'queued';
  const guard = fence(opts?.attempt);
  const write = await getDbDriver().run(
    'UPDATE pipeline_jobs SET state = ?, last_error = ?, updated_at = ? WHERE id = ?' + guard.sql,
    [state, String(error).slice(0, 500), nowIso(), id, ...guard.args],
  );
  return write.changes === 1 ? state : 'superseded';
}

// New projects are created inside the pipeline. Existing projects require a
// fresh owner check at dispatch, including jobs queued before the role split.
export async function mayRunJob(job: Pick<PipelineJobRow,'projectId'|'userId'|'type'>) {
  const project=await getDbDriver().get<{user_id:string|null}>('SELECT user_id FROM projects WHERE id=?',[job.projectId]);
  if (!project) return job.type === 'create';
  return !!job.userId && project.user_id===job.userId;
}
const jobOwner = `EXISTS (SELECT 1 FROM projects p WHERE p.id=pipeline_jobs.project_id AND p.user_id=pipeline_jobs.user_id)`;

// Never offer a whole-job retry while a project's video may already be paid for.
// Use one query for the visible jobs, and the same predicates on the write itself.
const protectedVideo = `EXISTS (SELECT 1 FROM project_video_submissions s
  WHERE s.project_id=pipeline_jobs.project_id AND s.status IN ('sending','accepted','uncertain'))`;
const pausedProject = `EXISTS (SELECT 1 FROM project_video_controls c
  WHERE c.project_id=pipeline_jobs.project_id AND c.paused=1)`;

export async function recoveryForJobs(jobs: PipelineJobRow[], db: DbExecutor = getDbDriver()) {
  const failed = jobs.filter(j => j.state === 'failed');
  const ids = failed.map(j => j.id);
  const guards = ids.length ? await db.query<{id: string; hold: string}>(
    `SELECT id, CASE WHEN NOT ${jobOwner} THEN 'JOB_OWNER_REQUIRED' WHEN type='create' AND ${protectedVideo} THEN 'VIDEO_SUBMISSION_PENDING'
      WHEN type='create' AND ${pausedProject} THEN 'VIDEO_SUBMISSION_PAUSED' ELSE '' END AS hold
     FROM pipeline_jobs WHERE id IN (${ids.map(() => '?').join(',')})`, ids) : [];
  const labels = new Map(guards.map(r => [r.id, r.hold]));
  return new Map(failed.map(j => [j.id, jobRecovery(labels.get(j.id) || j.lastError, j.updatedAt)]));
}

/** v10.4.2: 任务列表(死信 UI 消费;按创建时间倒序)。 */
/**
 * 列任务。
 *
 * v12.233(对抗复检收尾 · 跨租户泄露):此前**无 user 过滤** —— 任意登录用户都能
 * 枚举全平台最近 50 条任务,含他人 projectId 与 ideaPreview(创意前 60 字)。
 * 路由注释当时写「单租户演示语义」,但生产一部署就是多租户,那句话等于给漏洞背书。
 * 现在 `userId` 是**必须显式传入**的过滤条件;要全量(运维/admin)得显式传 `allUsers: true`,
 * 让「我要跨租户读」变成代码里看得见的决定,而不是默认行为。
 */
export async function listPipelineJobs(
  opts?: { state?: PipelineJobState; limit?: number; userId?: string; allUsers?: boolean; currentAccessOnly?: boolean },
): Promise<PipelineJobRow[]> {
  const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 200);
  const conds: string[] = [];
  const params: unknown[] = [];
  if (opts?.state) { conds.push('state = ?'); params.push(opts.state); }
  if (!opts?.allUsers) {
    // 未显式要全量 → 必须按 user 过滤;没给 userId 就用查不到的哨兵(空集,绝不泄露)
    conds.push('user_id = ?' + (opts?.currentAccessOnly ? currentJobAccess : ''));
    params.push(opts?.userId || '__no_auth__');
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const rows = await getDbDriver().query<any>(
    `SELECT *, CASE WHEN state='queued' THEN ${queueHold('pipeline_jobs')} ELSE '' END AS hold
     FROM pipeline_jobs ${where} ORDER BY created_at DESC LIMIT ${limit}`, params);
  return rows.map(rowToJob);
}

/**
 * v10.4.2: 死信重投 —— 仅 failed 可重投(防止把 running 投成双跑)。
 * 保留 attempts(>1 → worker 走续跑断点装载,不重复生成);清 last_error。
 * 每次手动重投给一次新机会:下次失败 attempts 已超限 → 直接回死信。
 */
export async function requeueJob(id: string, reader?: string, expectedUpdate?: string, db: DbExecutor = getDbDriver()): Promise<boolean> {
  const job = await getPipelineJob(id, reader, db);
  if (!job || job.state !== 'failed' || (expectedUpdate !== undefined && job.updatedAt !== expectedUpdate)) return false;
  if (!jobRecovery(job.lastError, job.updatedAt).retry) return false;
  const r = await db.run(
    `UPDATE pipeline_jobs SET state = 'queued', notice_read_at=NULL, last_error = '', updated_at = ? WHERE id = ? AND state = 'failed'
      AND updated_at=? AND attempts=? AND COALESCE(last_error,'')=?
      AND (type <> 'create' OR (NOT ${protectedVideo} AND NOT ${pausedProject}))`
      + (reader === undefined ? '' : ' AND user_id=? AND ' + jobOwner),
    [nowIso(), id, job.updatedAt, job.attempts, job.lastError, ...(reader === undefined ? [] : [reader])],
  );
  return (r.changes ?? 0) > 0;
}

/** 心跳 15s × 6 次未达 = 判孤儿(留足 ffmpeg 重载下事件循环抖动的余量) */
export const ORPHAN_STALE_MS = 90_000;

/**
 * v11.0.1: 孤儿任务回收 —— 按**心跳超时**判定,开机与运行期周期扫描共用。
 *
 * 取代 v10.4.1 的「开机把所有 running 重置」:多副本下旧做法会把**别的副本
 * 正在执行**的任务踢回 queued 造成双跑(v11.0 部署文档列为最高风险限位)。
 * 心跳法只回收真死的:heartbeat_at 超 staleMs 未更新(运行中的 job 每 15s
 * 心跳一次,活着永远不会过期;空心跳的历史行视为孤儿)。
 *
 * 语义保留:requeue 不动 attempts(→ worker 按 attempt>1 走断点续跑);
 * 超 24h 的 queued/running → failed(过期不再 surprise 续跑)。
 * 多副本并发安全:UPDATE WHERE state='running' 行级互斥,双副本同时扫不双跑。
 * 时钟假设:跨副本比较 ISO 时间戳,要求各副本 NTP 对时(偏差 ≪ 90s)。
 */
export async function recoverOrphanJobs(staleMs: number = ORPHAN_STALE_MS): Promise<{ requeued: number; expired: number }> {
  const drv = getDbDriver();
  const t = nowIso();
  const cutoff24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  // v12.23.0(评审):先抓将被过期的 create 任务的 project_id,过期后把这些项目 status 回写 failed,
  // 否则这些项目(尤其多集剧集)永远卡 active(job 已 failed、孤儿扫描不再处理、面板轮询不停)。
  const toExpire = await drv.query(
    `SELECT project_id FROM pipeline_jobs WHERE state IN ('queued','running') AND created_at < ? AND type = 'create'`,
    [cutoff24h],
  );
  const exp = await drv.run(
    `UPDATE pipeline_jobs SET state = 'failed', last_error = '过期未执行(超 24h)', updated_at = ?
     WHERE state IN ('queued','running') AND created_at < ?`,
    [t, cutoff24h],
  );
  for (const r of (toExpire as any[])) {
    if (!r?.project_id) continue;
    try {
      const { updateProjectById } = await import('./project-repo');
      await updateProjectById(r.project_id, { status: 'failed' });
    } catch { /* 非阻塞 */ }
  }
  // v11.0.3: 顺带清超 24h 任务的进度事件(回放窗口已过,防表无限增长)
  await drv.run(
    `DELETE FROM pipeline_job_events WHERE job_id IN (SELECT id FROM pipeline_jobs WHERE created_at < ?)`,
    [cutoff24h],
  );
  const staleCutoff = new Date(Date.now() - staleMs).toISOString();
  // An interrupted worker cannot prove that a pending request was rejected.
  // Hold for explicit review. A later receipt alone never initiates a new job.
  const stale = "state='running' AND (heartbeat_at IS NULL OR heartbeat_at='' OR heartbeat_at < ?)";
  await drv.run(
    `UPDATE pipeline_jobs SET state='failed', step='video-review', updated_at=?,
     last_error='工作进程中断，请先人工核实服务商订单和账单。'
     WHERE ${stale} AND type='create' AND ${protectedVideo}`,
    [t, staleCutoff],
  );
  const req = await drv.run(
    `UPDATE pipeline_jobs SET state = 'queued', updated_at = ?
     WHERE ${stale} AND (type <> 'create' OR NOT ${protectedVideo})`,
    [t, staleCutoff],
  );
  return { requeued: req.changes ?? 0, expired: exp.changes ?? 0 };
}
