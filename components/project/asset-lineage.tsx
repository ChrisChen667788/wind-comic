'use client';

import { useState } from 'react';
import type { ViewAsset } from '@/lib/asset-views';
import { inputCaption, inputLinks, revisionDetails, sourceKinds, type Lineage } from '@/lib/asset-lineage';

function identity(row: ViewAsset) {
  return [sourceKinds.get(row.type), row.shotNumber ? '第 ' + row.shotNumber + ' 镜' : '',
    'v' + (row.version || 1)].filter(Boolean).join(' · ');
}

export function AssetLineage({ index, result, locate }: {
  index: Lineage;
  result: string;
  locate: Map<string, () => void>;
}) {
  const [path, setPath] = useState<{id:string; via?:string}[]>([{id:result}]);
  if (!index.rows.has(result)) return <p role="status">结果已移除，请选择其他素材。</p>;
  // Refreshes may leave both records in the project while removing the link between them.
  const broken=path.findIndex(({id,via},i)=>i===0 ? id!==result :
    !inputLinks(index,path[i-1].id)?.some(({node,candidates})=>node.key===via&&candidates.includes(id)));
  if (broken>=0) return <div className="mt-3 flex flex-wrap items-center gap-2">
    <p role="status">来源连线已变化，请从上一个有效节点重新核对。</p>
    <button type="button" className="p-2 underline"
      onClick={()=>setPath(broken===0?[{id:result}]:path.slice(0,broken))}>返回有效来源</button>
  </div>;
  const current = index.rows.get(path.at(-1)!.id);
  const inputs = current && inputLinks(index, current.id);
  if (!current) return <p role="status">该版本已不可用，请返回结果。</p>;
  const settings = revisionDetails(current);
  return <section aria-label="来源连线" className="mt-3 rounded-lg border border-white/20 p-3 text-xs leading-relaxed">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-medium">来源连线 · 上溯 {path.length-1} 层</h3>
      {path.length > 1 && <button type="button" className="underline" onClick={()=>setPath(path.slice(0,-1))}>返回上一层</button>}
    </div>
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <ol className="min-w-0 flex-1 space-y-2">
        {inputs?.map(({node,candidates},i) => <li key={i} className="rounded border border-white/20 p-2">
          <div className="text-[var(--cinema-amber)]">{inputCaption(node)}</div>
          {!candidates.length && <span>没有可匹配的项目原件</span>}
          {candidates.length>1 && <p>同一来源匹配到多个版本，请逐一核对。</p>}
          {candidates.map((id,match) => {
            const row = index.rows.get(id)!;
            const open = locate.get(id);
            return <div key={id} className="flex flex-wrap items-center gap-2 py-1">
              <span>{candidates.length>1 && (match+1)+'. '}{identity(row)}</span>
              {open ? <button type="button" onClick={open} className="p-1 underline">定位原件</button> : <span>非当前工作区卡片</span>}
              {path.some(step=>step.id===id) ? <span>已在路径中</span> :
                inputLinks(index,id)?.length ? <button type="button" className="p-1 underline"
                  onClick={()=>setPath([...path,{id,via:node.key}])}>继续上溯</button> : null}
            </div>;
          })}
        </li>)}
        {!inputs?.length && <li>{inputs ? '未记录到输入图' : '该版本没有有效的来源记录'}</li>}
      </ol>
      <span aria-hidden="true" className="self-center text-xl text-amber-200 sm:-rotate-90">↓</span>
      <div className="min-w-0 flex-1 rounded border border-amber-300/50 p-3">
        <strong>{identity(current)}</strong>
        <p className="[overflow-wrap:anywhere]">{current.name}</p>
        <p>{settings.length ? settings.join(' · ') : '无已记录的调整项'}</p>
        {locate.has(current.id) && <button type="button" className="mt-2 underline" onClick={locate.get(current.id)}>定位结果</button>}
      </div>
    </div>
    <p className="mt-2 opacity-75">连线来自项目保存的参考记录。版本号属于当前找到的素材，无法据此确认引擎实际采用了哪些输入。</p>
  </section>;
}
