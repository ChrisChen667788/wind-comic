import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { JobInbox } from '@/app/dashboard/jobs/job-inbox';

vi.mock('@/lib/auth', () => ({ getToken: () => null }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function delayedInbox() {
  const reads: { offset: number; finish: (value: Response) => void }[] = [];
  vi.stubGlobal('fetch', (url: string) => new Promise<Response>((finish) => {
    const offset = new URL(url, 'http://localhost').searchParams.get('offset');
    reads.push({ offset: Number(offset), finish });
  }));
  render(<JobInbox />);
  return {
    offsets: () => reads.map((r) => r.offset),
    complete: async (index: number, more: boolean, status = 200) => {
      await act(async () => {
        reads[index].finish(Response.json({ items: [], more }, { status }));
      });
    },
  };
}

const button = (name: string) => screen.getByRole('button', { name });

it('cannot jump past a slow inbox page based on the previous page having more rows', async () => {
  const inbox = delayedInbox();
  await inbox.complete(0, true);
  fireEvent.click(button('下一页'));
  fireEvent.click(button('下一页'));
  expect(inbox.offsets()).toEqual([0, 100]);
  await inbox.complete(1, true);
  fireEvent.click(button('下一页'));
  expect(inbox.offsets()).toEqual([0, 100, 200]);
  await inbox.complete(2, false, 403);
  expect(screen.getByRole('alert')).toBeTruthy();
  fireEvent.click(button('上一页'));
  expect(inbox.offsets()).toEqual([0, 100, 200, 100]);
});

it('allows a slow read to finish across polling ticks and resumes polling after it settles', async () => {
  vi.useFakeTimers();
  const inbox = delayedInbox();
  await act(async () => { await vi.advanceTimersByTimeAsync(31_000); });
  expect(inbox.offsets()).toEqual([0]);
  await inbox.complete(0, true);
  expect(button('下一页')).toBeTruthy();
  await act(async () => { await vi.advanceTimersByTimeAsync(14_000); });
  expect(inbox.offsets()).toEqual([0, 0]);
});

it('manual refresh can supersede a stalled read and late results cannot restore old access', async () => {
  const inbox = delayedInbox();
  fireEvent.click(button('刷新收件箱'));
  expect(inbox.offsets()).toEqual([0, 0]);
  await inbox.complete(1, false, 403);
  await inbox.complete(0, true);
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '下一页' })).toBeNull();
});

it.each([401, 403, 404, 409])(
  'drops stale projects on a denied change (%i) even with a stalled or late read',
  async (status) => {
    const page = {
      more: true,
      items: [{
        id: 'failed-job', projectId: 'draft', title: '旧项目标题', episode: 1, shots: [2],
        kind: 'failed', stage: '分镜', updated: '2026-12-20T00:00:00Z', version: 'a',
        handler: 'editor', read: false, revision: 0,
        choices: [{ id: 'editor', name: '旧处理人', group: 'team' }],
      }],
    };
    const methods: string[] = [];
    const held: ((response: Response) => void)[] = [];
    vi.stubGlobal('fetch', async (_url: string, options: RequestInit) => {
      methods.push(options?.method ?? 'GET');
      if (options?.method === 'PATCH') return Response.json({}, { status });
      if (methods.length === 1) return Response.json(page);
      return new Promise<Response>((resolve) => held.push(resolve));
    });
    render(<JobInbox />);
    await screen.findByRole('link', { name: '打开项目' });
    fireEvent.click(button('刷新收件箱'));
    await act(async () => { fireEvent.click(button('标为已读')); });
    expect(document.body.textContent).not.toContain('旧项目标题');
    expect(document.body.textContent).not.toContain('旧处理人');
    expect(screen.queryByRole('link', { name: '打开项目' })).toBeNull();
    expect(screen.queryByRole('button', { name: '下一页' })).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain(status === 409 ? '已变化' : '权限');
    expect((button('刷新收件箱') as HTMLButtonElement).disabled).toBe(false);
    expect(methods).toEqual(status === 409 ? ['GET', 'GET', 'PATCH', 'GET'] : ['GET', 'GET', 'PATCH']);
    fireEvent.click(button('刷新收件箱'));
    await act(async () => { held.pop()!(Response.json({ items: [], more: false })); });
    await act(async () => { for (const finish of held) finish(Response.json(page)); });
    expect(screen.getByText('本页没有待核回执或失败任务。')).toBeTruthy();
    expect(document.body.textContent).not.toContain('旧项目标题');
    expect(methods.filter((method) => method === 'PATCH')).toHaveLength(1);
  },
);

it('removes the same project from the adjacent queue and ignores an older in-flight queue response', async () => {
  const { default: JobsPage } = await import('@/app/dashboard/jobs/page');
  const queue = {
    workerActive: true,
    jobs: [{
      id: 'failed-job', projectId: 'old-project', state: 'failed', attempts: 1,
      ideaPreview: '未公开的情节片段', createdAt: '2026-12-20T00:00:00Z',
    }],
  };
  let reads = 0;
  let finish!: (r: Response) => void;
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    if (url === '/api/pipeline-jobs') {
      if (++reads === 1) return Response.json(queue);
      return new Promise<Response>((resolve) => { finish = resolve; });
    }
    if (options.method === 'PATCH') return Response.json({}, { status: 403 });
    return Response.json({
      more: false, items: [{
        id: 'failed-job', projectId: 'old-project', title: '旧项目标题', shots: [2],
        kind: 'failed', stage: '分镜', updated: '2026-12-20T00:00:00Z', version: 'a',
        handler: '', read: false, revision: 0, choices: [],
      }],
    });
  });
  render(<JobsPage />);
  await screen.findByText('未公开的情节片段');
  fireEvent.click(button('刷新'));
  expect(reads).toBe(2);
  await act(async () => { fireEvent.click(button('标为已读')); });
  expect(document.body.textContent).not.toContain('未公开的情节片段');
  await act(async () => { finish(Response.json(queue)); });
  expect(document.body.textContent).not.toContain('未公开的情节片段');
  expect(document.querySelector('[href*="old-project"]')).toBeNull();
});
