'use client';
import { offlineTemplate } from '@/lib/offline-plan';

export function OfflineTemplate({ shots }: { shots: { shotNumber: number }[] }) {
  const template = offlineTemplate(shots);
  function download() {
    if (!template) return;
    const node = document.createElement('a');
    const data = new Blob([JSON.stringify(template, null, 2) + '\n'], { type: 'application/json' });
    node.href = URL.createObjectURL(data);
    node.download = 'render-plan.json';
    node.click();
    window.setTimeout(() => URL.revokeObjectURL(node.href), 60000);
  }
  return (
    <details className="space-y-2 rounded-lg border border-white/15 p-3">
      <summary className="cursor-pointer font-semibold text-white">离线渲染与恢复</summary>
      <p>
        适用于装有源码和开发依赖的本机。清单仅按当前镜头顺序列出占位文件名，不含原片、项目名、剧本或下载地址。
      </p>
      {template ? (
        <>
          <p>
            把有权使用的本机原片放在单独的私有目录，按清单命名。默认硬切，可在清单中调整首尾范围和入场转场。每份文件上限
            48 MiB，成片最长 120 秒且不超过 3,600 帧。
          </p>
          <ol className="grid gap-1">
            {template.clips.map((c, i) => (
              <li key={c.file}>
                {i + 1}. 镜 {shots[i].shotNumber} → {c.file}
              </li>
            ))}
          </ol>
          <button
            type="button"
            className="min-h-10 rounded-lg border border-white/20 px-3 hover:bg-white/10"
            onClick={download}
          >
            下载离线清单模板
          </button>
          <p>在源码目录运行</p>
          <code className="block break-all rounded bg-black/30 p-2">
            node --import tsx scripts/render-local.ts /私有目录/render-plan.json
          </code>
          <p>
            中断后再次运行同一命令。完成的片段会在本机校验后复用。清单旁的 .wind-comic-offline
            目录包含私有视频，请勿上传。
          </p>
        </>
      ) : (
        <p>模板适用于 1 至 8 个镜号不重复的镜头。长片请分批准备离线清单。</p>
      )}
    </details>
  );
}
