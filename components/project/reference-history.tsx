'use client';

import { referenceHistoryRows } from '@/lib/storyboard-latest';
import { useState } from 'react';
import { readTrace, sourceLabels, type ReferenceTrace } from '@/lib/reference-trace';

interface Asset {
  id:string;
  type:string;
  shotNumber?:number;
  createdAt?:string;
  updatedAt?:string;
  data?:{referenceTrace?:unknown};
  mediaUrls?:string[];
  referenceKeys?:string[];
}

type Entry = {id:string; kind:'分镜'|'视频'; at:string; trace?:ReferenceTrace};
type History = {entries:Map<number,Entry[]>; originals:Map<string,string>; ambiguous:Set<string>};

/** Only resolve existing, authorized project assets. No request to a past provider address. */
export function groupReferenceHistory(assets:Asset[]):History {
  const entries=new Map<number,Entry[]>(), originals=new Map<string,string>();
  const ambiguous = new Set<string>();
  for (const asset of assets) {
    const url = asset.mediaUrls?.[0];
    if (typeof url==='string' && /^\/api\/serve-file\?/.test(url) && Array.isArray(asset.referenceKeys)) {
      for (const key of asset.referenceKeys) {
        // One provider URL can be reused for several different downloads.
        // A third match must not undo a conflict found earlier in the list.
        if (ambiguous.has(key)) continue;
        const existing = originals.get(key);
        if (existing && existing !== url) {
          originals.delete(key);
          ambiguous.add(key);
        } else {
          originals.set(key, url);
        }
      }
    }
  }
  for (const {row:asset,kind} of referenceHistoryRows(assets)) {
    if (!asset.shotNumber || asset.shotNumber<1 || !Number.isSafeInteger(asset.shotNumber)) continue;
    const trace=readTrace(asset.data?.referenceTrace);
    if (!trace && !asset.mediaUrls?.[0]) continue;
    const list=entries.get(asset.shotNumber) ?? [];
    list.push({id:asset.id,kind,at:asset.createdAt || '',trace});
    entries.set(asset.shotNumber,list);
  }
  return {entries,originals,ambiguous};
}

export function ReferenceHistory({shot,history}:{shot:number;history:History}) {
  const [open,setOpen]=useState(false);
  const entries=history.entries.get(shot) ?? [];
  return <details onToggle={e=>setOpen(e.currentTarget.open)} className="mt-2 border-t border-white/10 pt-2 text-xs leading-relaxed">
    <summary className="cursor-pointer">参考来源 · 第 {shot} 镜</summary>
    {open && <div className="space-y-2 py-2 [overflow-wrap:anywhere]">
      <p className="opacity-75">按时间从新到旧。记录制作时准备的参考，具体采用情况由生成引擎决定。编号按项目和图片地址区分。</p>
      {entries.length===0 && <p>没有来源记录。</p>}
      {entries.map(({id,kind,at,trace})=><div key={id} className="border-l border-white/20 pl-2">
        <p className="text-[var(--cinema-amber)]">{kind} · {at && !Number.isNaN(Date.parse(at)) ? new Date(at).toLocaleString('zh-CN') : '时间未知'}</p>
        {!trace ? <p>旧素材未记录参考来源</p> : !trace.nodes.length ? <p>本次未记录到参考图</p> :
          <ul>{trace.nodes.map(node=>{
            const image = history.originals.get(node.key);
            return <li key={node.key} className="mt-1">
              {node.firstFrame && <strong>首帧 · </strong>}
              {node.roles.map(role=>sourceLabels[role]).join(' / ')}
              {node.fromShot && <span>（第 {node.fromShot} 镜）</span>}
              <code className="ml-1 opacity-75" title={node.key}>{node.key.slice(0,10)}</code>
              {image ? <a href={image} target="_blank" rel="noreferrer" className="ml-1 underline">查看项目原图</a> :
                <span className="ml-1 opacity-70">{history.ambiguous.has(node.key)
                  ? '匹配到多个版本，请对照原素材' : '未匹配到本地原图'}</span>}
            </li>;
          })}</ul>}
      </div>)}
    </div>}
  </details>;
}
