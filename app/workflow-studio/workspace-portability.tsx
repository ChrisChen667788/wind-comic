'use client';
import { useRef, useState } from 'react';
import { type WorkflowGraph, STEP_CATALOG } from '@/lib/agent-workflow-core';
import {
  exportWorkspace,
  inspectWorkspace,
  workspaceCopy,
  maxWorkspaceSize,
  type WorkspaceCheck,
  type WorkspacePackage,
} from '@/lib/workspace-contract';
function download(pkg: WorkspacePackage) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' }));
  link.href = url;
  link.download = 'wind-comic-workspace-v1.json';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
export function WorkspacePortability({
  graph,
  disabled,
  apply,
}: {
  graph: WorkflowGraph;
  disabled: boolean;
  apply: (g: WorkflowGraph) => void;
}) {
  const [check, set] = useState<WorkspaceCheck | null>(null);
  const [notice, say] = useState('');
  const [reading, wait] = useState(false);
  const sequence = useRef(0);
  async function preview(file?: File) {
    const seq = ++sequence.current;
    set(null);
    say('');
    wait(false);
    if (!file) return;
    if (file.size > maxWorkspaceSize) {
      say('文件超出 256 KiB。');
      return;
    }
    wait(true);
    try {
      const text = await file.text();
      if (sequence.current === seq) set(inspectWorkspace(text));
    } catch {
      if (sequence.current === seq) say('未能读取文件。');
    } finally {
      if (sequence.current === seq) wait(false);
    }
  }
  const button = 'min-h-11 rounded-lg border border-white/20 px-3 disabled:opacity-50';
  return (
    <details className="mb-4 rounded-xl border border-white/15 p-3 text-sm leading-6">
      <summary className="cursor-pointer font-semibold">工作区交接 · 结构 v1</summary>
      <p className="mt-2 text-white/75">
        只带步骤与连线。名称、脚本、媒体、账号、模型参数和密钥不会随文件转移。选择文件只在本机预览，不会保存或启动生成。
      </p>
      <fieldset disabled={disabled} className="mt-3 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={button}
            onClick={() => {
              const pkg = exportWorkspace(graph);
              if (!pkg) {
                say('当前结构有缺失依赖、自定义参数或不支持的步骤，无法安全导出。');
                return;
              }
              download(pkg);
              say('已导出当前结构。');
            }}
          >
            导出当前结构
          </button>
          <label className="relative inline-flex min-h-11 items-center rounded-lg border border-indigo-300 px-3 focus-within:ring-2">
            选择本地工作区
            <input
              aria-label="选择本地工作区"
              type="file"
              accept=".json,application/json"
              className="absolute inset-0 w-full cursor-pointer opacity-0"
              onChange={(e) => {
                const f = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                void preview(f);
              }}
            />
          </label>
        </div>
        <p role="status">{reading ? '正在核对…' : notice}</p>
        {check && (
          <div className="mt-2">
            <p>
              {check.legacy ? '旧版步骤图 · 可选迁移到 v1' : check.steps.length ? '工作区 v1' : '文件未应用'}{' '}
              · {check.steps.length} 步
            </p>
            {check.upgrade && (
              <p className="text-white/80">
                内置适配器的输入输出匹配。
                {check.replay ? '支持标准结构的步骤重跑。' : '真实运行不支持分步重跑。'}
                引擎授权和余额尚未验证。
              </p>
            )}
            {!!check.issues.length && (
              <ul role="alert" className="text-amber-200">
                {check.issues.map((msg, i) => (
                  <li key={i}>{msg}</li>
                ))}
              </ul>
            )}
            {!!check.steps.length && (
              <ol className="mt-2 max-h-64 overflow-auto rounded-lg bg-black/20 p-2">
                {check.steps.map((s, i) => (
                  <li className="break-words border-b border-white/10 py-1" key={i}>
                    {i + 1}. {STEP_CATALOG[s.kind].label} ·{' '}
                    {s.dependsOn.length
                      ? '接收第 ' + s.dependsOn.map((k) => k + 1).join('、') + ' 步'
                      : '起点'}
                    <span className="block text-xs leading-5 text-white/70">
                      {s.inputs.join('、') || '未声明'} → {s.outputs.join('、') || '未知'}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {check.upgrade && (
                <button
                  type="button"
                  className={button}
                  onClick={() => {
                    if (!check.upgrade || disabled) return;
                    apply(workspaceCopy(check.upgrade));
                    set(null);
                    say('已打开未保存的副本。请重新填写创意。');
                  }}
                >
                  作为新副本打开
                </button>
              )}
              {check.legacy && check.upgrade && (
                <button type="button" className={button} onClick={() => download(check.upgrade!)}>
                  只下载升级版
                </button>
              )}
              <button
                type="button"
                className={button}
                onClick={() => {
                  set(null);
                  say('');
                }}
              >
                取消预览
              </button>
            </div>
          </div>
        )}
      </fieldset>
    </details>
  );
}
