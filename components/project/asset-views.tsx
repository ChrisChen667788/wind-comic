'use client';

import { useEffect, useMemo, useState } from 'react';
import { lineageIndex } from '@/lib/asset-lineage';
import { AssetLineage } from './asset-lineage';
import { indexViews, maxSaved, restoreViews, viewIds, workspaceViews,
  type ViewAsset, type ViewItem, type ViewMemory, type WorkspaceView } from '@/lib/asset-views';

export const assetAnchor = (id: string) => 'workspace-asset-' + id;
type Props = {
  project: string;
  account?: string;
  assets: ViewAsset[];
  open: (view: WorkspaceView, id: string) => void;
};

export function AssetViews(props: Props) {
  const scope = JSON.stringify([props.account, props.project]);
  return <ProjectViews {...props} key={scope} storageKey={props.account ? 'wc:views:1:' + scope : undefined}/>;
}

export function assetTitle({asset,view}: ViewItem) {
  const name = asset.name || workspaceViews[view];
  return (asset.shotNumber ? '第 ' + asset.shotNumber + ' 镜 · ' : '') + name + ' · v' + (asset.version || 1);
}

// Number only visually identical labels, in id order independent of fetch order.
// A pin always stores the actual id, never the position or the displayed suffix.
function titlesForView(items: ViewItem[]) {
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

function ProjectViews({ assets, project, open, storageKey }: Props & { storageKey?: string }) {
  const { index, groups } = useMemo(() => indexViews(project, assets), [assets, project]);
  const labels=useMemo(()=>new Map(viewIds.map(v=>[v,titlesForView(groups.get(v)??[])] as const)),[groups]);
  const [result, select] = useState<string>();
  const graph = useMemo(() => result ? lineageIndex(project, assets) : null, [project, assets, result]);
  const [state, setState] = useState(() => restoreViews(null));
  const [unavailable, setUnavailable] = useState(!storageKey);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (storageKey) {
      try { setState(restoreViews(sessionStorage.getItem(storageKey))); }
      catch { setUnavailable(true); }
    }
    setReady(true);
  }, [storageKey]);
  function save(next: ViewMemory) {
    setState(next);
    if (!storageKey) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next));
      setUnavailable(false);
    } catch { setUnavailable(true); }
  }
  const remove = (id: string) => save({ ...state, saved: state.saved.filter(v => v !== id) });
  const shared = state.saved;
  const view = state.view;
  const items = groups.get(view) ?? [];
  if (!ready || (!index.size && !shared.length)) return null;
  return <details className="cinema-card mb-4 p-3 text-xs">
    <summary className="cursor-pointer py-2 font-medium">项目工作区 · 已固定 {shared.length} 项</summary>
    <p className="mb-3 opacity-80">在不同视图间保留常用素材。定位会打开对应项目卡片。</p>
    <div role="group" aria-label="素材视图" className="flex flex-wrap gap-1">
      {viewIds.map(v => <button key={v} type="button" aria-pressed={v === view}
        className="rounded px-3 py-2 aria-pressed:bg-amber-200 aria-pressed:text-black"
        onClick={() => {select(undefined); save({ ...state, view: v });}}>{workspaceViews[v]} · {groups.get(v)?.length}</button>)}
    </div>
    <div className="my-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section>
        <h3 className="mb-1 font-medium">{workspaceViews[view]}素材</h3>
        {!items.length && <p>当前视图还没有素材。</p>}
        <ul className="max-h-72 overflow-y-auto">
          {items.map(({ asset, view }) => {
            const selected = shared.includes(asset.id);
            return <li className="flex items-center gap-2 border-t border-white/10 py-1" key={asset.id}>
              <button type="button" className="min-w-0 flex-1 py-2 text-left underline [overflow-wrap:anywhere]"
                onClick={() => open(view, asset.id)}>{labels.get(view)?.get(asset.id)}</button>
              {(view==='storyboard'||view==='videos') && <button type="button" className="shrink-0 p-2 underline"
                aria-expanded={asset.id===result} onClick={()=>select(result===asset.id?undefined:asset.id)}>
                {result===asset.id?'收起':'来源'}
              </button>}
              <button type="button" className="shrink-0 rounded border px-3 py-2 disabled:opacity-60"
                disabled={!selected && shared.length >= maxSaved}
                onClick={() => selected ? remove(asset.id) : save({ ...state, saved: [...shared, asset.id] })}>
                {selected ? '取消固定' : '固定'}
              </button>
            </li>;
          })}
        </ul>
      </section>
      <section>
        <h3 className="mb-1 font-medium">跨视图固定 · {shared.length} / {maxSaved}</h3>
        {!shared.length && <p>固定后可从任一视图返回原卡片。</p>}
        {shared.length >= maxSaved && <p>已达上限，移除一项后可继续固定。</p>}
        <ul className="max-h-72 overflow-y-auto">
          {shared.map((id,i) => {
            const item = index.get(id);
            return <li className="flex flex-wrap items-center gap-2 border-t border-white/10 py-2" key={id}>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item ?
                workspaceViews[item.view] + ' · ' + labels.get(item.view)?.get(id) : '原卡片已替换或不可用'}</span>
              {item && <button type="button" className="p-2 underline" onClick={() => open(item.view,id)}>定位</button>}
              <button type="button" className="p-2 underline" aria-label={'移除第 '+(i+1)+' 个固定项'} onClick={() => remove(id)}>移除</button>
            </li>;
          })}
        </ul>
        {shared.length > 0 && <button type="button" className="py-2 underline" onClick={() => save({...state,saved:[]})}>清空固定项</button>}
      </section>
    </div>
    {result && graph && <AssetLineage key={result} index={graph} result={result}
      locate={new Map([...index.values()].map(({view,asset})=>[asset.id,()=>open(view,asset.id)]))}/>}
    <p role="status" className="opacity-80">{unavailable ? '当前只能在页面内保留选择。' : '仅在当前账号、项目和浏览器标签页保留。'}</p>
  </details>;
}
