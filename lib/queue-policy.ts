import { breakDown, lockedIntent } from './script-intent';

export const ACCOUNT_LIMIT = 2;
export const AGE_LIMIT_MS = 120_000;

// Use the actual server-side shot split, never a caller's cost or priority hint.
export function shortJob(type: string, payload: unknown) {
  if (!payload || typeof payload !== 'object') return false;
  const input = payload as Record<string, unknown>;
  if (type === 'voice-retake')
    return (
      Array.isArray(input.shots) &&
      input.shots.length === 1 &&
      Number.isInteger(input.shots[0]?.shotNumber) &&
      input.shots[0].shotNumber > 0
    );
  if (type !== 'create' || !lockedIntent(input.scriptIntent) || typeof input.idea !== 'string') return false;
  const script = breakDown(input.idea, input.scriptIntent);
  return script.ok && script.shots.length === 1;
}
export function queueReason(row: { hold: string; short_job: number; created_at: string }, now = Date.now()) {
  if (row.hold === 'receipt') return '先核对视频回执，已暂停重试';
  if (row.hold === 'paused') return '项目已暂停视频提交';
  if (row.hold === 'creator') return '等待同账号的创作任务完成';
  if (row.hold === 'full') return '同账号已有两项运行，等待空位';
  if (Date.parse(row.created_at) <= now - AGE_LIMIT_MS) return '已入队两分钟，同负载下按入队时间优先';
  return row.short_job === 1 ? '单镜或单句，同负载下短任务优先' : '常规任务，同档按入队时间排序';
}
