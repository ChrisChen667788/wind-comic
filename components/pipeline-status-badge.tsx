'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

/**
 * 创作工坊顶栏的状态行。v12.454。
 *
 * 此前这里**写死**是「创作中」:开机失败(401/403/402/429/断网)或 SSE 报 error 之后,
 * 只弹一个几秒就消失的浮层,顶栏仍旧写着「创作中」、节点仍是「等待编剧完成…」——
 * 与「跑得慢」完全无法区分,用户会一直干等。失败必须**留在界面上**。
 *
 * 状态存在 store 的 `pipelineError`(由 lib/pipeline-failure 写入)。
 * 单独拆成组件是为了能真渲染着测 —— 顶栏整体要 auth / ReactFlow 一堆环境,
 * 而「状态到底显示成什么」正是这一版要保证的事,不能只靠扫源码。
 */
import { useRef } from 'react';
import { useProjectWorkspaceStore } from '@/lib/store';

export function PipelineStatusBadge() {
  const uiText = useWorkbenchText();
  const dialog = useRef<HTMLDialogElement>(null);
  const pipelineError = useProjectWorkspaceStore(s => s.pipelineError);
  const isProducing = useProjectWorkspaceStore(s => s.isProducing);

  if (pipelineError) {
    return (
      <>
        <button type="button" data-pipeline-status="error" aria-haspopup="dialog"
          title={pipelineError.message} onClick={() => dialog.current?.showModal()}
          className="block max-w-[min(42ch,42vw)] truncate text-left text-xs font-medium text-amber-300 underline decoration-dotted underline-offset-4">
          {uiText("已中断 ·")} {pipelineError.message}
        </button>
        <dialog aria-label="查看中断原因" ref={dialog} className="fixed inset-0 m-auto w-[min(24rem,90vw)] rounded-xl border border-white/15 bg-neutral-950 p-5 text-white shadow-2xl backdrop:bg-black/70">
          <h2 className="font-semibold text-amber-300">创作已中断</h2>
          <p className="my-4 whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">{pipelineError.message}</p>
          <form method="dialog" className="flex justify-end">
            <button className="rounded-lg bg-white/10 px-4 py-2 text-sm hover:bg-white/20">关闭</button>
          </form>
        </dialog>
      </>
    );
  }
  return (
    <div
      data-pipeline-status={isProducing ? 'running' : 'idle'}
      className="text-[10px] text-white/25 font-medium tracking-wider uppercase"
    >
      {uiText("创作中")}
    </div>
  );
}
