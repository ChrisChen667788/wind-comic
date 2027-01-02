// @vitest-environment jsdom
import { afterEach, it, expect, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { WorkspacePortability } from '@/app/workflow-studio/workspace-portability';
import { defaultWorkflow } from '@/lib/agent-workflow-core';
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('旧图先在本机预览，主动打开才生成独立副本。无 API 请求或原地写入', async () => {
  const apply = vi.fn(),
    request = vi.fn();
  vi.stubGlobal('fetch', request);
  const graph = defaultWorkflow();
  render(<WorkspacePortability apply={apply} graph={graph} disabled={false} />);
  fireEvent.click(screen.getByText('工作区交接 · 结构 v1'));
  const read = (data: string) =>
    fireEvent.change(screen.getByLabelText('选择本地工作区'), {
      target: { files: [{ size: data.length, text: async () => data }] },
    });
  read(JSON.stringify(graph));
  const button = await screen.findByText('作为新副本打开');
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(apply).toHaveBeenCalledTimes(1);
  expect(apply.mock.calls[0][0].id).not.toEqual(graph.id);
  read(JSON.stringify({ nodes: [{ id: 'a', kind: 'custom', dependsOn: [] }] }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText('作为新副本打开')).toBeNull();
  expect(request).not.toHaveBeenCalled();
});
