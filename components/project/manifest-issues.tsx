'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';
import { useMemo, useState } from 'react';
import { type ProjectManifest } from '@/lib/portable-manifest';

type Row = ProjectManifest['assets'][number];
const names: Record<Row['kind'], string> = {
  storyboard: '分镜图',
  'storyboard-sketch': '构图草图',
  video: '视频',
  final_video: '成片',
  script: '剧本',
  timeline: '时间线',
  character: '角色',
  scene: '场景',
  prop: '道具',
  audio: '音频',
  'shot-audio': '逐镜配音',
  voice: '人声',
  music: '配乐',
  sfx: '音效',
  subtitle: '字幕',
  cover: '封面',
  styleBible: '画风图',
  plan: '策划',
  other: '其他素材',
};
const reasons = {
  unavailable: ['缺失或已变化', '找回原件后重试'],
  invalid: ['引用无效', '检查素材来源'],
  deferred: ['未扫描', '分批整理后重试'],
  external: ['外链', '另存到本机后核对'],
} as const;
const priority = Object.keys(reasons);
const pageSize = 5;

function problems(manifest: ProjectManifest) {
  return manifest.assets
    .flatMap((row, index) =>
      row.files.flatMap((file, position) =>
        file.state === 'ready'
          ? []
          : [{ index, position, kind: row.kind, shot: row.shot, state: file.state }],
      ),
    )
    .sort(
      (a, b) =>
        priority.indexOf(a.state) - priority.indexOf(b.state) || (a.shot ?? Infinity) - (b.shot ?? Infinity),
    );
}

// Only display fields already validated by previewManifest. Do not echo input filenames or hashes.
export function ManifestIssues({ manifest }: { manifest: ProjectManifest }) {
  const uiText = useWorkbenchText();
  const issues = useMemo(() => problems(manifest), [manifest]);
  const [first, setFirst] = useState(0);
  if (!issues.length) return null;
  const end = Math.min(first + pageSize, issues.length);
  return (
    <details className="my-2 rounded border border-white/15 px-2">
      <summary className="cursor-pointer py-2 text-amber-200">{uiText("待核对的引用（")}{issues.length}）</summary>
      <ul className="divide-y divide-white/10">
        {issues.slice(first, end).map((item) => (
          <li key={item.index + '-' + item.position} className="py-2">
            <div>
              {item.shot === null ? uiText("项目素材") : '镜 ' + item.shot} · {names[item.kind]} {uiText("· 文件")}{' '}
              {item.position + 1}
            </div>
            <div className="opacity-75">
              {reasons[item.state][0]}，{reasons[item.state][1]}。
            </div>
          </li>
        ))}
      </ul>
      {issues.length > pageSize && (
        <div className="flex flex-wrap items-center justify-between gap-1 pb-2">
          <button
            type="button"
            className="underline disabled:opacity-40"
            disabled={!first}
            onClick={() => setFirst(first - pageSize)}
          >
            {uiText("上一页")}
          </button>
          <span aria-live="polite">
            {first + 1}–{end} / {issues.length}
          </span>
          <button
            type="button"
            className="underline disabled:opacity-40"
            disabled={end === issues.length}
            onClick={() => setFirst(end)}
          >
            {uiText("下一页")}
          </button>
        </div>
      )}
    </details>
  );
}
