import { currentProjectAssets } from './storyboard-latest';

export const workspaceViews = {
  characters: '角色',
  scenes: '场景',
  storyboard: '分镜',
  videos: '审片',
} as const;
export type WorkspaceView = keyof typeof workspaceViews;
export const viewIds = Object.keys(workspaceViews) as WorkspaceView[];
const kinds = new Map<string, WorkspaceView>([
  ['character', 'characters'], ['scene', 'scenes'], ['storyboard', 'storyboard'], ['video', 'videos'],
]);

export type ViewAsset = {
  id: string;
  name: string;
  type: string;
  version: number;
  projectId?: string;
  shotNumber?: number;
  createdAt?: string;
  updatedAt?: string;
  data?: Record<string, unknown>;
  mediaUrls?: string[];
  referenceKeys?: string[];
};
export type ViewItem = { asset: ViewAsset; view: WorkspaceView };
export function indexViews(project: string, input: ViewAsset[]) {
  const index = new Map<string, ViewItem>();
  const groups = new Map(viewIds.map(view => [view, [] as ViewItem[]]));
  const rows = input.filter(row => row && (!row.projectId || row.projectId === project));
  for (const asset of currentProjectAssets(rows)) {
    const view = kinds.get(asset.type);
    if (!view || typeof asset.id !== 'string' || !asset.id || index.has(asset.id)) continue;
    const item = { asset, view };
    index.set(asset.id, item);
    groups.get(view)!.push(item);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => (a.asset.shotNumber ?? 0) - (b.asset.shotNumber ?? 0));
  }
  return { index, groups };
}

export type ViewMemory = { view: WorkspaceView; saved: string[] };
export const maxSaved = 16;
export function restoreViews(raw: string | null): ViewMemory {
  const fallback: ViewMemory = { view: 'characters', saved: [] };
  if (!raw || raw.length > 20000) return fallback;
  try {
    const data = JSON.parse(raw);
    if (!viewIds.includes(data?.view) || !Array.isArray(data.saved)) return fallback;
    const valid = data.saved.filter((id: unknown) =>
      typeof id === 'string' && id.length > 0 && id.length <= 256);
    return { view: data.view, saved: [...new Set<string>(valid)].slice(0, maxSaved) };
  } catch { return fallback; }
}

export function assetTitle({asset,view}: ViewItem) {
  const name = asset.name || workspaceViews[view];
  return (asset.shotNumber ? '第 ' + asset.shotNumber + ' 镜 · ' : '') + name + ' · v' + (asset.version || 1);
}

// Number only visually identical labels, in id order independent of fetch order.
// A pin always stores the actual id, never the position or the displayed suffix.
export function titlesForView(items: ViewItem[]) {
  const byTitle=new Map<string, string[]>();
  const labels=new Map<string,string>();
  for (const item of items) {
    const title=assetTitle(item);
    const ids=byTitle.get(title);
    if (ids) ids.push(item.asset.id);
    else byTitle.set(title,[item.asset.id]);
  }
  for (const [title,ids] of byTitle) {
    ids.sort().forEach((id,i)=>labels.set(id,ids.length===1 ? title : title+' · 同名 '+(i+1)+'/'+ids.length));
  }
  return labels;
}
