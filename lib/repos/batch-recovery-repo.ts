import { getDbDriver, type DbExecutor } from '../db-driver';
import { pipelineCostForBudget } from '../mock-cost';
import { scriptBudget } from '../script-intent';
import { recoveryLabel } from '../job-recovery';
import { getPipelineJob, recoveryForJobs, requeueJob, type PipelineJobRow } from './pipeline-job-repo';

export type ResumeRow = {
  id: string;
  projectId: string;
  group: 'done' | 'active' | 'ready' | 'review';
  reason: string;
  estimate: number | null;
  attempts: number;
  updated: string;
};
export type ResumePreview = { rows: ResumeRow[]; estimatedCny: number; unknown: number };
export class RecoveryChanged extends Error {}
function estimate(job: PipelineJobRow) {
  const spec = job.payload;
  if (job.type !== 'create' || !spec || typeof spec.idea !== 'string' || !spec.idea.trim()) return null;
  try {
    const value = pipelineCostForBudget({
      videoProvider: spec.videoProvider,
      ...(spec.pilotAttempt && { videoShots: 0 }),
      ...scriptBudget(spec.idea, spec.scriptIntent, spec.requirements?.defaultShotSeconds),
    });
    return Number.isFinite(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
}
export function validSelection(ids: unknown): ids is string[] {
  return (
    Array.isArray(ids) &&
    ids.length > 0 &&
    ids.length <= 50 &&
    new Set(ids).size === ids.length &&
    ids.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 180)
  );
}
export async function previewRecovery(
  owner: string,
  ids: string[],
  tx: DbExecutor = getDbDriver(),
): Promise<ResumePreview> {
  if (!validSelection(ids)) throw new RecoveryChanged();
  const jobs: PipelineJobRow[] = [];
  for (const id of [...ids].sort()) {
    const job = await getPipelineJob(id, owner, tx);
    if (!job || job.userId !== owner) throw new RecoveryChanged();
    jobs.push(job);
  }
  const actions = await recoveryForJobs(jobs, tx);
  const idsToCheck = [
    ...new Set(jobs.filter((j) => j.type === 'create' && j.state === 'failed').map((j) => j.projectId)),
  ];
  const busy = idsToCheck.length
    ? await tx.query<{ project_id: string }>(
        `SELECT DISTINCT project_id FROM pipeline_jobs WHERE type='create' AND state IN ('running','queued') AND project_id IN (${idsToCheck.map(() => '?').join(',')})`,
        idsToCheck,
      )
    : [];
  const activeProjects = new Set(busy.map((r) => r.project_id));
  const rows = jobs.map((job): ResumeRow => {
    const common = { id: job.id, projectId: job.projectId, attempts: job.attempts, updated: job.updatedAt, estimate: null };
    if (job.state === 'done') return { ...common, group: 'done', reason: '已完成' };
    if (job.state === 'running' || job.state === 'queued')
      return { ...common, group: 'active', reason: '已在队列中' };
    if (job.step === 'video-review') return { ...common, group: 'review', reason: '进程中断，请单独核对订单' };
    const recovery = actions.get(job.id);
    if (!recovery?.retry || recovery.kind === 'rate')
      return { ...common, group: 'review', reason: recovery ? recoveryLabel[recovery.kind] : '请先核对' };
    if (
      job.type === 'create' &&
      (activeProjects.has(job.projectId) ||
        jobs.some(
          (j) =>
            j.type === 'create' && j.projectId === job.projectId && j.id !== job.id && j.state !== 'done',
        ))
    )
      return { ...common, group: 'review', reason: '同项目多任务，请单独核对' };
    const amount = estimate(job);
    if (amount === null) return { ...common, group: 'review', reason: '费用未知，请单独核对' };
    return { ...common, group: 'ready', reason: '可恢复', estimate: amount };
  });
  return {
    rows,
    estimatedCny: Math.round(rows.reduce((total, r) => total + (r.estimate ?? 0), 0) * 100) / 100,
    unknown: rows.filter((r) => r.group === 'review').length,
  };
}
export async function applyRecovery(
  owner: string,
  ids: string[],
  expected: unknown,
  selected?: string[],
) {
  return getDbDriver().transaction(async (tx) => {
    const preview = await previewRecovery(owner, ids, tx);
    if (JSON.stringify(expected) !== JSON.stringify(preview)) throw new RecoveryChanged();
    // Validate the entire quote first. Filtering the input IDs before calculating
    // eligibility could hide competing work on the same project.
    if (selected !== undefined && !validSelection(selected)) throw new RecoveryChanged();
    const wanted = selected ? new Set(selected) : null;
    const ready = preview.rows.filter((x) => x.group === 'ready' && (!wanted || wanted.has(x.id)));
    if (!ready.length || (wanted && ready.length !== wanted.size)) throw new RecoveryChanged();
    for (const row of ready) {
      if (!(await requeueJob(row.id, owner, row.updated, tx))) throw new RecoveryChanged();
    }
    return ready.length;
  });
}
