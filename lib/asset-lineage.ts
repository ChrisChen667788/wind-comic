import { readTrace, sourceLabels, type TraceNode } from './reference-trace';
import { CANDIDATE_VARIANTS } from './candidate-grid';
import { SHOT_SIZES, CAMERA_ANGLES, LENS_PRESETS, MOVEMENTS } from './cinematography';
import type { ViewAsset } from './asset-views';

const sources = new Set(['character', 'scene', 'storyboard', 'storyboard-sketch', 'styleBible']);
export const sourceKinds = new Map([
  ['character', '角色'], ['scene', '场景'], ['storyboard', '分镜'],
  ['storyboard-sketch', '构图草图'], ['styleBible', '风格图'], ['video', '视频'],
]);
export function lineageIndex(project: string, assets: ViewAsset[]) {
  const rows = new Map<string, ViewAsset>();
  const byKey = new Map<string, Set<string>>();
  for (const row of assets) {
    if (!row || (row.projectId && row.projectId !== project) || !sourceKinds.has(row.type)) continue;
    rows.set(row.id, row);
    if (!sources.has(row.type) || !Array.isArray(row.referenceKeys)) continue;
    for (const key of row.referenceKeys) {
      if (typeof key !== 'string' || !/^[0-9a-f]{32}$/.test(key)) continue;
      const refs = byKey.get(key) ?? new Set();
      refs.add(row.id);
      byKey.set(key, refs);
    }
  }
  return {rows, byKey};
}
export type Lineage = ReturnType<typeof lineageIndex>;

export function inputLinks(index: Lineage, id: string) {
  const trace = readTrace(index.rows.get(id)?.data?.referenceTrace);
  return trace?.nodes.map(node => {
    const candidates = [...(index.byKey.get(node.key) ?? [])].filter(key => key !== id);
    return { node, candidates };
  });
}

export function inputCaption(node: TraceNode) {
  return [
    node.firstFrame ? '首帧' : '',
    node.fromShot ? '第 ' + node.fromShot + ' 镜' : '',
    ...node.roles.map(key => sourceLabels[key]),
  ].filter(Boolean).join(' · ');
}

// Read only structured changes. Free-form prompts and remote addresses stay out of the diagram.
export function revisionDetails(row: ViewAsset) {
  const data = row.data ?? {};
  const labels: string[] = [];
  if (data.picked === true && typeof data.fromCandidate === 'string' && /^cand-[1-9]$/.test(data.fromCandidate)) {
    const index = Number(data.fromCandidate.slice(-1));
    const known = CANDIDATE_VARIANTS.find(option => option.label === data.variantLabel);
    labels.push('采用第 ' + index + ' 格' + (known ? ' · ' + known.label : ''));
  }
  if (data.regenerated === true) labels.push('重新生成');
  if (data.cameoRetried === true) labels.push('已重试角色匹配');
  if (typeof data.duration === 'number' && data.duration > 0 && Number.isFinite(data.duration))
    labels.push(data.duration + ' 秒');
  const spec = data.cameraSpec as Record<string, unknown> | undefined;
  for (const [field, presets] of [['shotSize',SHOT_SIZES],['angle',CAMERA_ANGLES],['lens',LENS_PRESETS],
    ['movement',MOVEMENTS]] as const) {
    const value = presets.find(entry => entry.id === spec?.[field]);
    if (value) labels.push(value.label);
  }
  return labels;
}
