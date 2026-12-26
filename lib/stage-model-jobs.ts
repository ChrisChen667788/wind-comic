/**
 * lib/stage-model-jobs — Tripo 生成从提交到入库(v13.36)。服务端用。
 *
 * 没有后台进程:前端轮询到哪,任务就推进到哪。任务号在提交那一刻就落库,所以关掉页面、重启服务都不丢 ——
 * 下次打开素材库接着等,Tripo 那边结果保留 7 天。
 */
import { contentHashKey, storagePut } from './storage';
import { creditsToCny, findReusable, generationCredits, tagsFromPrompt, type GenerateJob } from './stage-model-generate';
import { BUILTIN_MODELS, MODEL_NAME_MAX, type ModelCategory, type ModelGrade, type StageModel } from './stage-models';
import { ingestStageModel } from './stage-model-ingest';
import { getJob, lastDone, modelHoldId, settleModelJob, moveJob, openJob, toJob, type JobRow } from './repos/stage-model-job-repo';
import { getStageModel, listStageModels } from './repos/stage-model-repo';
import { cnyPerCredit, downloadTripoModel, queryTripo, submitTripo, TripoError, type TripoImage } from '@/services/tripo.service';
import { mockEnginesEnabled } from './mock-providers';

export interface GenerateInput { prompt: string; category: ModelCategory; grade: ModelGrade; image?: TripoImage; confirmed: boolean }
export type StartResult =
  | { kind: 'matches'; matches: StageModel[]; credits: number }
  | { kind: 'budget'; message: string; guard: unknown }
  | { kind: 'job'; job: GenerateJob };

const RETRY_MIN = 0.5;
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

export async function startGeneration(userId: string, input: GenerateInput): Promise<StartResult> {
  const { prompt, category, grade, image } = input;
  const credits = mockEnginesEnabled() ? 0 : generationCredits(grade, !!image);
  const requestKey = contentHashKey(Buffer.from(JSON.stringify([prompt.replace(/\s+/g, ' ').toLowerCase(), category, grade, image ? contentHashKey(image.data) : ''])));

  if (!input.confirmed) {
    const before = await lastDone(userId, requestKey);
    const same = before?.model_id ? await getStageModel(before.model_id, userId) : null;
    const similar = findReusable(prompt, category, grade, [...(await listStageModels(userId)), ...BUILTIN_MODELS]);
    const matches = [...(same ? [same] : []), ...similar.filter((m) => m.id !== same?.id)];
    if (matches.length) return { kind: 'matches', matches, credits };
  }

  // Coalesce identical submissions before reserving: a second tab may see no
  // remaining budget solely because the first tab already paid for this model.
  const { row, fresh } = await openJob({ userId, requestKey, category, grade, prompt, credits });
  if (!fresh) return { kind: 'job', job: await toJob(row) };
  try {
    const { assertBudget } = await import('./budget-enforce');
    const { withBudgetHold } = await import('./budget-hold');
    const amount = creditsToCny(credits, cnyPerCredit());
    const b = await withBudgetHold(async hold => {
      const result = await assertBudget({ userId, pendingCostCny: amount, hold });
      if (result.allow && amount > 0) {
        // Follow the provider's seven-day task retention window.
        await hold.transfer(modelHoldId(row.id), new Date(Date.now() + 7 * 86400_000));
      }
      return result;
    });
    if (!b.allow) {
      await moveJob(row.id, 'submitting', 'failed', { error: '预算不足，未提交' });
      return { kind: 'budget', message: b.guard.message, guard: b.guard };
    }
  } catch (error) {
    await moveJob(row.id, 'submitting', 'failed', { error: '暂时无法检查预算，未提交' });
    throw error;
  }

  try {
    const taskId = await submitTripo(grade, prompt, image);
    if (!(await moveJob(row.id, 'submitting', 'running', { task_id: taskId }))) console.error('[stage-models] 已提交给 Tripo，但任务号保存失败');
  } catch (e) {
    const unsure = !(e instanceof TripoError) || e.submitted === 'unknown';
    const why = e instanceof TripoError ? e.message : '提交未完成';
    await moveJob(row.id, 'submitting', 'failed', { error: unsure ? `${why}。不确定 Tripo 收没收到,没有自动重试(免得扣两次)—— 先到 Tripo 后台看一眼任务记录` : why });
  }
  return { kind: 'job', job: await toJob((await getJob(row.id, userId))!) };
}

/** 往前推一步:查一次 Tripo,做完了就下载入库。多个标签页同时轮询也只会入库、记账一次 */
export async function advanceJob(row: JobRow): Promise<GenerateJob> {
  const reload = async () => toJob((await getJob(row.id, row.user_id))!);
  if (row.status === 'submitting') {
    // 提交到一半服务停了:不知道 Tripo 收没收到,不能替用户再提交一次
    await moveJob(row.id, 'submitting', 'failed', { error: '提交时服务中断,不确定 Tripo 收没收到 —— 先到 Tripo 后台看一眼任务记录' }, minutesAgo(3));
    return reload();
  }
  if (row.status === 'saving') {
    // 入库到一半服务停了:放回去,下次轮询重新下载
    await moveJob(row.id, 'saving', 'running', {}, minutesAgo(5));
    return reload();
  }
  if (row.status !== 'running') return toJob(row);
  // 已经花了钱、上次没取回来:隔一会儿再取,别每 3 秒重下一遍几十 MB
  if (Number(row.billed) && row.error && row.updated_at > minutesAgo(RETRY_MIN)) return toJob(row);

  let task;
  try { task = await queryTripo(row.task_id); } catch (e) {
    // 2001 = 没有这个任务:换过账户或区域、或早过了 7 天保留期 —— 再查一万次也不会有
    if (e instanceof TripoError && e.code === 2001) {
      await moveJob(row.id, 'running', 'failed', { error: 'Tripo 那边查不到这个任务(换过密钥或站点,或已过 7 天保留期)' });
      return reload();
    }
    return { ...(await toJob(row)), error: '这次没查到进度,会接着查' };
  }
  if (task.status === 'running') { await moveJob(row.id, 'running', 'running', { progress: task.progress }); return reload(); }
  if (task.status === 'failed') { await moveJob(row.id, 'running', 'failed', { error: task.error }); return reload(); }

  // Tripo 说完成 = 钱已经花了。这里就记账(只记一次),后面下载、入库成不成都不影响它
  const credits = task.credits ?? Number(row.credits);
  try {
    await settleModelJob(row, credits, creditsToCny(credits, cnyPerCredit()));
  } catch {
    return { ...(await toJob(row)), error: '模型已生成，未能记账。会重新查询原任务，无需重新生成。' };
  }

  if (task.status === 'unavailable') {
    await moveJob(row.id, 'running', 'failed', { error: task.error + '，请先核对服务端用量，不会自动重新生成' });
    return reload();
  }
  if (!(await moveJob(row.id, 'running', 'saving', { progress: 99 }))) return reload();   // 另一个请求抢先了
  try {
    const buf = await downloadTripoModel(task.modelUrl, row.prompt);
    const r = await ingestStageModel(row.user_id, buf, { category: row.category, grade: row.grade, name: row.prompt.slice(0, MODEL_NAME_MAX), tags: tagsFromPrompt(row.prompt) });
    if (r.ok) await moveJob(row.id, 'saving', 'done', { model_id: r.model.id, progress: 100, error: null });
    else {
      // 入不了库也把原文件留下,让用户拿去处理后再传
      const raw = await storagePut(buf, 'model/gltf-binary', '.glb');
      await moveJob(row.id, 'saving', 'failed', { error: `模型做好了,但入不了库:${r.error}`, file_url: `/api/serve-file?key=${raw.key}` });
    }
  } catch (e) {
    // 下载断了、磁盘或对象存储一时不可用:东西还在 Tripo 那边,放回去过会儿再取
    const reason = e instanceof Error && ((e as NodeJS.ErrnoException).code === 'ENOSPC' || /^ENOSPC[: ]/.test(e.message))
      ? '（ENOSPC，请释放存储空间）' : '';
    console.warn('[stage-models] 模型取回失败，稍后重试' + reason);
    await moveJob(row.id, 'saving', 'running', { error: '模型做好了,取回时出了问题,会自动再试' + reason });
  }
  return reload();
}
