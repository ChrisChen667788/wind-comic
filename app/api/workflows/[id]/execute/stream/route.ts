/**
 * /api/workflows/[id]/execute/stream  · v4.1.5
 *
 * SSE 版工作流执行. POST { mode?: 'dry-run'|'real', input?, onFailure? }.
 * 实时推每步: step-start → step-done/step-error → 最终 done{result} / error.
 *
 * 对比同步 /execute: 拖拽编辑器能边跑边亮每个节点状态, 不必等整条跑完.
 *
 * Auth: 需登录, 仅自己的工作流.
 */
import { getUserFromRequest } from '../../../../auth/lib';
import { getWorkflow } from '@/lib/agent-workflow';
import { executeWorkflow } from '@/lib/workflow-engine';
import { runWorkflowReal, checkRealRunCapability } from '@/lib/workflow-real-runner';
import { createSSEResponse, type SSESend } from '@/lib/sse';
import { beginStudioRun, recoverStudioRun } from '@/lib/workflow-checkpoints';
import '@/lib/workflow-builtins';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const payload = getUserFromRequest(request);
  if (!payload) return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });

  const wf = await getWorkflow(id);
  if (!wf) return new Response(JSON.stringify({ error: '工作流不存在' }), { status: 404 });
  if (wf.userId !== payload.sub) return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 });

  let body: any = {};
  try { body = request.body ? await request.json() : {}; } catch {
    return Response.json({ error: '工作流请求不完整' }, { status: 400 });
  }
  const mode = body?.mode === 'real' ? 'real' : 'dry-run';
  const onFailure: 'continue' | 'abort' = body?.onFailure === 'continue' ? 'continue' : 'abort';
  const input = body?.input && typeof body.input === 'object' ? body.input : {};
  // v12.448(对抗复查挖出,v4.1.4 起就在):input.projectId 此前**从不校验归属** —— 真跑会把结果写进这个项目、
  // 编排器还会读它的导演台站位与参考视频;任何登录用户填别人的项目号就能越权读写。带了就必须有编辑权限。
  if (input.projectId != null && input.projectId !== '') {
    const { requireProjectAccess } = await import('@/lib/auth-guard');
    const g = await requireProjectAccess(request as any, String(input.projectId), body?.mode === 'real' ? 'spend' : 'edit');
    if (!g.ok) return new Response(JSON.stringify({ error: '无权在该项目上运行工作流' }), { status: 403 });
  }

  // A custom graph may not support checkpoints. It must still match the graph
  // that was confirmed in the editor before the save and execute requests.
  if (body?.expectedGraph !== undefined && JSON.stringify(body.expectedGraph) !== JSON.stringify(wf.graph)) {
    return Response.json({error:'工作流已更改，请重新核对后再执行。本次没有运行任何步骤。'},{status:409});
  }

  if (body?.recover !== undefined) {
    const status = recoverStudioRun({ owner: payload.sub, graph: wf.graph, mode, input }, body.recover);
    return status ? Response.json(status, { headers: { 'Cache-Control': 'no-store' } })
      : Response.json({ error: '暂时查不到这次运行。请核对原工作流、服务实例和时间，不要重复提交。' }, { status: 404 });
  }
  if (mode === 'real') {
    const cap = checkRealRunCapability();
    if (!cap.llm) return new Response(JSON.stringify({ error: cap.reason }), { status: 400 });
  }

  const studio = body?.studio === undefined ? undefined
    : beginStudioRun({ owner: payload.sub, graph: wf.graph, mode, input }, body.studio);
  if (studio === null) return Response.json({ error: '运行记录失效或计划已变化，请核对输入与工作流。本次没有执行。' }, { status: 409 });
  const graph = studio?.graph ?? wf.graph;
  return createSSEResponse(async (send: SSESend, signal) => {
    const hooks = {
      signal, replay: studio?.replay, states: studio?.states,
      onFailure: studio ? onFailure : undefined,
      onStepStart: (nodeId: string, kind: string) => send({ event: 'step-start', data: { nodeId, kind } }),
      onStepDone: (nodeId: string) => send({ event: 'step-done', data: { nodeId } }),
      onStepError: (nodeId: string, error: string) => send({ event: 'step-error', data: { nodeId, error } }),
    };
    send({ event: 'start', data: { workflowId: id, mode, checkpointId: studio?.id } });

    if (mode === 'real') {
      const result = await runWorkflowReal(graph, { idea: String(input.idea ?? ''), projectId: input.projectId }, undefined, hooks);
      send({ event: 'done', data: { dryRun: false, result, checkpoint: studio?.finish(result) } });
      return;
    }
    const result = await executeWorkflow(graph, {
      signal, replay: studio?.replay,
      input,
      onFailure,
      onStepStart: hooks.onStepStart,
      onStepDone: hooks.onStepDone,
      onStepError: hooks.onStepError,
    });
    send({ event: 'done', data: { dryRun: true, result, checkpoint: studio?.finish(result) } });
  }, { upstreamSignal: request.signal });
}
