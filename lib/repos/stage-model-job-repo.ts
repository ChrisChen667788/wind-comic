/**
 * lib/repos/stage-model-job-repo — Tripo 生成任务(v13.36),走 DbDriver(SQLite / PG)。
 * 状态只往前走:submitting → running → saving → done / failed;每一步都带着「从哪个状态来」的条件更新,并发时只有一个能成。
 */
import { nanoid } from 'nanoid';
import { recordCostLog } from './cost-log-repo';
import { getDbDriver } from '../db-driver';
import type { DesktopMode, GenerateJob, GenerateStatus } from '../stage-model-generate';
import type { ModelCategory, ModelGrade } from '../stage-models';
import { getStageModel } from './stage-model-repo';

export interface JobRow {
  desktop_mode?: DesktopMode | '';
  credit_channel?: 'api' | 'studio' | 'pending';
  estimated?: number;
  studio_quote?: number;
  id: string; user_id: string; request_key: string; task_id: string; status: GenerateStatus; progress: number; category: ModelCategory; grade: ModelGrade;
  prompt: string; credits: number; billed: number; model_id: string | null; file_url: string | null; error: string | null; created_at: string; updated_at: string;
}

const now = () => new Date().toISOString();
const ACTIVE = `('submitting', 'running', 'saving')`;

/** 占位:同样的请求已经有一个在跑就返回它(`fresh: false`),调用方不得再提交 */
export async function openJob(j: { userId: string; requestKey: string; category: ModelCategory; grade: ModelGrade; prompt: string; credits: number }): Promise<{ row: JobRow; fresh: boolean }> {
  const id = nanoid(), ts = now(), d = getDbDriver();
  const r = await d.run(
    `INSERT INTO stage_model_jobs (id, user_id, request_key, status, category, grade, prompt, credits, created_at, updated_at)
     VALUES (?, ?, ?, 'submitting', ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    [id, j.userId, j.requestKey, j.category, j.grade, j.prompt, j.credits, ts, ts],
  );
  const row = r.changes
    ? await getJob(id, j.userId)
    : await d.get<JobRow>(`SELECT * FROM stage_model_jobs WHERE user_id = ? AND request_key = ? AND status IN ${ACTIVE}`, [j.userId, j.requestKey]);
  if (!row) return openJob(j);   // 占着位的那个刚好在这一瞬间做完了 —— 位置空出来,重新占
  return { row, fresh: r.changes > 0 };
}

export const getJob = (id: string, userId: string): Promise<JobRow | null> =>
  getDbDriver().get<JobRow>('SELECT * FROM stage_model_jobs WHERE id = ? AND user_id = ?', [id, userId]);

/** 上次一模一样的请求做出来的那件 */
export const lastDone = (userId: string, requestKey: string): Promise<JobRow | null> =>
  getDbDriver().get<JobRow>(`SELECT * FROM stage_model_jobs WHERE user_id = ? AND request_key = ? AND status = 'done' ORDER BY created_at DESC LIMIT 1`, [userId, requestKey]);

/** 还要给用户看的:没做完的(页面重开时接着等)+ 付了钱却没入成库、原文件还等着他下载的 */
export const openJobs = (userId: string): Promise<JobRow[]> =>
  getDbDriver().query<JobRow>(`SELECT * FROM stage_model_jobs WHERE user_id = ? AND (status IN ${ACTIVE} OR (status = 'failed' AND file_url IS NOT NULL)) ORDER BY created_at`, [userId]);

/** 用户说不要了;只能清掉失败的 */
export const dismissJob = async (id: string, userId: string): Promise<boolean> =>
  (await getDbDriver().run(`DELETE FROM stage_model_jobs WHERE id = ? AND user_id = ? AND status = 'failed'`, [id, userId])).changes > 0;

export const modelHoldId = (id: string) => 'stage-model:' + id;

/** Marking billed, writing the ledger, and releasing the estimate are one commit. */
export async function settleModelJob(row: JobRow, credits: number, costCny: number, channel: 'api' | 'studio' = 'api', estimated = false, reused = false) {
  await getDbDriver().transaction(async tx => {
    const result = await tx.run(
      "UPDATE stage_model_jobs SET billed = 1, credits = ?, credit_channel = ?, estimated = ? WHERE id = ? AND user_id = ? AND status = 'running' AND billed = 0",
      [credits, channel, Number(estimated), row.id, row.user_id],
    );
    if (!result.changes) return;
    // The credit log also records zero-cost router reuse. It never changes currency totals.
    await tx.run(
      'INSERT INTO stage_model_credit_events(job_id, user_id, channel, basis, credits, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [row.id, row.user_id, channel, reused ? 'reused' : estimated ? 'estimated' : 'reported',
        reused ? 0 : credits, new Date().toISOString()],
    );
    if (!reused && (credits > 0 || channel === 'studio')) {
      const ok = await recordCostLog({
        userId: row.user_id, engine: channel === 'studio' ? 'tripo-studio-3d' : 'tripo-3d',
        costCny: channel === 'studio' ? 0 : costCny,
        metadata: { credits, grade: row.grade, jobId: row.id, ...(row.desktop_mode ? { channel, estimated } : {}) },
      }, tx);
      if (!ok) throw new Error('模型用量写入失败，请重新查询原任务');
    }
    await tx.run('DELETE FROM budget_holds WHERE id = ?', [modelHoldId(row.id)]);
  });
}

type Patch = Partial<Pick<JobRow, 'task_id' | 'progress' | 'credits' | 'desktop_mode' | 'credit_channel' | 'studio_quote' | 'estimated' | 'model_id' | 'file_url' | 'error'>>;

/** 从 `from` 变到 `to`;已经不在 `from`(或 `before` 之后动过)就不动,返回 false */
export async function moveJob(id: string, from: GenerateStatus, to: GenerateStatus, patch: Patch = {}, before?: string): Promise<boolean> {
  const cols = Object.entries(patch).filter(([, v]) => v !== undefined);
  const d = getDbDriver();
  const update = (tx: import('../db-driver').DbExecutor) => tx.run(
    `UPDATE stage_model_jobs SET status = ?, updated_at = ?${cols.map(([k]) => `, ${k} = ?`).join('')} WHERE id = ? AND status = ?${before ? ' AND updated_at < ?' : ''}`,
    [to, now(), ...cols.map(([, v]) => v), id, from, ...(before ? [before] : [])],
  );
  if (to !== 'failed') return (await update(d)).changes > 0;
  return d.transaction(async tx => {
    if (!(await update(tx)).changes) return false;
    await tx.run('DELETE FROM budget_holds WHERE id = ?', [modelHoldId(id)]);
    return true;
  });
}

export async function toJob(r: JobRow): Promise<GenerateJob> {
  const model = r.model_id ? await getStageModel(r.model_id, r.user_id) : null;
  return {
    id: r.id, status: r.status, progress: Number(r.progress), prompt: r.prompt, category: r.category, grade: r.grade, credits: Number(r.credits), createdAt: r.created_at, updatedAt: r.updated_at,
    ...(r.desktop_mode ? { channel: r.credit_channel, estimated: !!Number(r.estimated) } : {}),
    ...(r.error ? { error: r.error } : {}), ...(r.file_url ? { fileUrl: r.file_url } : {}), ...(model ? { model } : {}),
  };
}
