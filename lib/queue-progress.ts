export type ProgressItem = { id: string; state: 'queued' | 'running' | 'failed' | 'done'; step: string };
export type ProgressState = {
  jobs: Map<string, ProgressItem>;
  connected: boolean;
  received: boolean;
  sequence: number;
  text: string;
};
export function initialProgress(): ProgressState {
  return { jobs: new Map(), connected: true, received: false, sequence: 0, text: '' };
}
const labels = { queued: '等待执行', running: '执行中', failed: '执行失败', done: '已完成' };
const paused = (item: ProgressItem) =>
  item.state === 'running' && (item.step === 'video-paused' || item.step === 'video-review');
function stage(item: ProgressItem, steps: Record<string, string>) {
  return item.state === 'running' && Object.hasOwn(steps, item.step) ? steps[item.step] : '';
}
// Deliberately project a safe subset. Never read prompts, error messages or arbitrary step names aloud.
function message(item: ProgressItem, prev: ProgressItem | undefined, steps: Record<string, string>) {
  const detail = stage(item, steps);
  if (prev && prev.state === item.state && stage(prev, steps) === detail) return '';
  const recovering = prev && (prev.state === 'failed' || paused(prev)) && !paused(item);
  const name = /^pj_[A-Za-z0-9_-]{5,32}$/.test(item.id) ? '任务 ' + item.id.slice(-5) : '任务';
  const action =
    recovering && item.state === 'running'
      ? '已恢复执行'
      : recovering && item.state === 'queued'
        ? '已重新排队，等待执行'
        : paused(item)
          ? '已暂停'
          : labels[item.state];
  return [name, action, detail].filter(Boolean).join('，');
}
export function queueProgress(
  before: ProgressState,
  items: ProgressItem[] | null,
  steps: Record<string, string>,
): ProgressState {
  if (!items)
    return before.connected
      ? {
          ...before,
          connected: false,
          text: '任务状态暂时不可用，正在等待重新连接。',
          sequence: before.sequence + 1,
        }
      : before;
  const jobs = new Map<string, ProgressItem>();
  const changes: { item: ProgressItem; phrase: string }[] = [];
  for (const { id, state, step } of items) {
    if (!Object.hasOwn(labels, state) || jobs.has(id)) continue;
    const item = { id, state, step };
    jobs.set(id, item);
    const phrase = message(item, before.jobs.get(id), steps);
    if (phrase) changes.push({ item, phrase });
  }
  const parts: string[] = [];
  if (!before.connected) parts.push('任务列表已重新连接');
  if (!jobs.size && (!before.received || before.jobs.size)) parts.push('暂无任务');
  // Collapse simultaneous transitions, prioritizing failures and user intervention.
  if (changes.length > 3) {
    for (const state of ['failed', 'paused', 'queued', 'running', 'done'] as const) {
      const subset = changes.filter(({ item }) => (paused(item) ? 'paused' : item.state) === state);
      if (subset.length)
        parts.push(subset.length + ' 项' + (state === 'paused' ? '暂停待处理' : labels[state]));
    }
  } else {
    parts.push(...changes.map((c) => c.phrase));
  }
  return {
    jobs,
    connected: true,
    received: true,
    sequence: before.sequence + Number(parts.length > 0),
    text: parts.length ? parts.join('。') + '。' : before.text,
  };
}
