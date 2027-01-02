// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react';
import { initialProgress, queueProgress, type ProgressItem } from '@/lib/queue-progress';
import { QueueAnnouncer } from '@/components/dashboard/queue-announcer';
import JobsPage from '@/app/dashboard/jobs/page';
vi.mock('@/app/dashboard/jobs/job-inbox', () => ({ JobInbox: () => null }));
vi.mock('@/app/dashboard/jobs/batch-recovery', () => ({ BatchRecovery: () => null }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const steps = { video: '镜头视频', editor: '剪辑合成', 'video-paused': '暂停待处理' };
const row = (state: ProgressItem['state'], step = '', id = 'pj_xA123') => ({ state, step, id });
it('等待、执行、切换阶段、暂停、恢复、失败、重投、完成各播报一次', () => {
  let progress = initialProgress();
  for (const [job, phrase] of [
    [row('queued'), '等待执行'],
    [row('running', 'video'), '镜头视频'],
    [row('running', 'editor'), '剪辑合成'],
    [row('running', 'video-paused'), '已暂停'],
    [row('running', 'video'), '已恢复执行'],
    [row('failed'), '执行失败'],
    [row('queued'), '已重新排队'],
    [row('done'), '已完成'],
  ] as const) {
    const before = progress.sequence;
    progress = queueProgress(progress, [job], steps);
    expect(progress.sequence).toBe(before + 1);
    expect(progress.text).toContain(phrase);
    progress = queueProgress(progress, [{ ...job }], steps);
    expect(progress.sequence).toBe(before + 1);
  }
});
it('不朗读私有词句、上游错误或未知阶段，批量更新汇总，顺序调换和暂时离线不会反复播报', () => {
  const list = ['a', 'b', 'c', 'd'].map((id, i) => ({
    ...row(i === 1 ? 'failed' : 'running', 'secretStory', id),
    ideaPreview: '私有台词',
    lastError: '上游报错',
  }));
  const a = queueProgress(initialProgress(), list, steps);
  expect(a.text).toContain('1 项执行失败');
  expect(a.text).toContain('3 项执行中');
  expect(JSON.stringify([...a.jobs.values()])).not.toContain('私有台词');
  expect(queueProgress(a, [...list].reverse(), steps).sequence).toBe(1);
  const offline = queueProgress(a, null, steps);
  expect(queueProgress(offline, null, steps)).toBe(offline);
  const recovered = queueProgress(offline, list, steps);
  expect(recovered.text).toBe('任务列表已重新连接。');
  expect(queueProgress(recovered, [], steps).text).toContain('暂无任务');
  const one = queueProgress(initialProgress(), [list[0]], steps);
  expect(one.text).not.toMatch(/secretStory|上游报错|私有台词/);
});
it('同一内容轮询后保持播报节点，不移走输入焦点', () => {
  const view = (p: ReturnType<typeof initialProgress>) => (
    <>
      <input aria-label="创作" />
      <QueueAnnouncer progress={p} />
    </>
  );
  const { rerender } = render(view(initialProgress()));
  const current = screen.getByRole('textbox');
  current.focus();
  const a = queueProgress(initialProgress(), [row('queued')], steps);
  rerender(view(a));
  const node = screen.getByRole('status').firstChild;
  rerender(view(queueProgress(a, [row('queued')], steps)));
  expect(screen.getByRole('status').firstChild).toBe(node);
  expect(document.activeElement).toBe(current);
});
it('刷新先后返回相反时，不让过期结果覆盖完成状态。错误页不能误报空队列', async () => {
  let resolve!: (r: Response) => void;
  const delay = new Promise<Response>((r) => (resolve = r));
  const response = (job: ProgressItem) =>
    Response.json({
      workerActive: true,
      jobs: [{ ...job, createdAt: '2026-01-01', projectId: 'demo', attempts: 1 }],
    });
  const fetcher = vi
    .fn()
    .mockReturnValueOnce(delay)
    .mockResolvedValueOnce(response(row('done')))
    .mockResolvedValueOnce(new Response('', { status: 403 }));
  vi.stubGlobal('fetch', fetcher);
  render(<JobsPage />);
  const refresh = screen.getByRole('button', { name: '刷新' });
  fireEvent.click(refresh);
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('已完成'));
  await act(async () => {
    resolve(response(row('failed')));
    await delay;
  });
  expect(screen.getByRole('status').textContent).toContain('已完成');
  fireEvent.click(refresh);
  await screen.findByText(/任务状态暂时不可用/);
  expect(screen.queryByText(/暂无任务记录/)).toBeNull();
});
it('从搜索结果落到任务后，断网再重连仍保留用户当前焦点', async () => {
  const reply = () =>
    Response.json({
      workerActive: true,
      jobs: [{ ...row('running', 'video'), createdAt: '2026-01-01', projectId: 'demo', attempts: 1 }],
    });
  window.history.replaceState(null, '', '#job-pj_xA123');
  const scroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  try {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(reply())
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce(reply()),
    );
    render(<JobsPage />);
    await waitFor(() => expect(document.activeElement?.id).toBe('job-pj_xA123'));
    const refresh = screen.getByRole('button', { name: '刷新' });
    refresh.focus();
    fireEvent.click(refresh);
    await screen.findByText(/任务状态暂时不可用/);
    fireEvent.click(refresh);
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('已重新连接'));
    expect(document.activeElement).toBe(refresh);
    expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
  } finally {
    window.history.replaceState(null, '', location.pathname);
    HTMLElement.prototype.scrollIntoView = scroll;
  }
});
