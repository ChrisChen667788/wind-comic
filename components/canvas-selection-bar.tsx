'use client';

import { useState } from 'react';
import type { Arrangement, CanvasItem } from '@/lib/canvas-selection';

type Props = {
  items:(CanvasItem & {data:{label:string}})[];
  arrangement:Arrangement;
  undo?:()=>void;
  update:(state:Arrangement)=>void;
  select:(ids:string[])=>void;
  align:(axis:'row'|'column')=>void;
  boxing:boolean;
  toggle:()=>void;
  focus:()=>void;
};
export function CanvasSelectionBar({items,arrangement,undo,update,select,align,boxing,toggle,focus}:Props){
  const [name,setName]=useState('');
  const {groups,locked}=arrangement;
  const selected=items.filter(i=>i.selected).map(i=>i.id);
  const free=selected.filter(id=>!locked.includes(id));
  const canLock=free.length>0;
  const duplicate=groups.some(g=>g.name===name.trim());
  function group(){
    const label=name.trim()||Array.from({length:13},(_,i)=>'选择组 '+(i+1)).find(n=>!groups.some(g=>g.name===n))!;
    if(!selected.length||groups.some(g=>g.name===label))return;
    update({...arrangement,groups:[...groups,{name:label,ids:selected}]});
    setName('');
  }
  const button='rounded border border-white/20 px-2 py-1.5 disabled:opacity-40 aria-pressed:bg-amber-200 aria-pressed:text-black';
  return <div className="max-h-[40%] shrink-0 overflow-y-auto bg-neutral-950 p-2 text-xs text-white">
    <div className="flex flex-wrap items-center gap-2">
      <button className={button} type="button" aria-pressed={boxing} onClick={toggle}>框选</button>
      <span aria-live="polite">已选 {selected.length} · 锁定 {locked.length}</span>
      <button type="button" className={button} disabled={free.length<2} onClick={()=>align('row')}>横排</button>
      <button type="button" className={button} disabled={free.length<2} onClick={()=>align('column')}>竖排</button>
      <button type="button" className={button} disabled={!selected.length} onClick={()=>update({...arrangement,
        locked:canLock?[...locked,...free]:locked.filter(id=>!selected.includes(id))})}>{canLock||!selected.length?'锁定位置':'解锁位置'}</button>
      <button type="button" className={button} disabled={!selected.length} onClick={focus}>聚焦所选</button>
      <button type="button" className={button} disabled={!undo} onClick={undo}>撤销一步</button>
    </div>
    <details className="mt-1">
      <summary className="cursor-pointer py-1">选择与分组 · {groups.length} 组</summary>
      <p className="py-1 text-white/70">开启框选后从空白处拖动，也可以直接勾选。分组和位置锁定只保留到离开画布。</p>
      <div className="flex flex-wrap gap-3 py-2">
        {items.map(item=><label key={item.id} className="flex items-center gap-1">
          <input type="checkbox" checked={!!item.selected} onChange={()=>select(item.selected?selected.filter(id=>id!==item.id):[...selected,item.id])}/>
          {item.data.label}{locked.includes(item.id)?'（已锁）':''}
        </label>)}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input className="min-w-0 rounded bg-white/10 p-2" aria-label="组名" placeholder="输入组名" value={name} maxLength={24}
          onChange={e=>setName(e.target.value)}/>
        <button type="button" disabled={!selected.length||duplicate||groups.length>=12} className={button} onClick={group}>新建分组</button>
        <button type="button" disabled={!selected.length} className={button} onClick={()=>select([])}>取消选择</button>
        {duplicate&&<span>请换一个组名。</span>}
        {groups.length>=12&&<span>最多 12 组，请先移除一组。</span>}
      </div>
      <div className="flex flex-wrap gap-2 py-2">
        {groups.map(g=><div key={g.name} className="flex max-w-full gap-1">
          <button type="button" className={button+' break-all'} onClick={()=>select(g.ids)}>{g.name} · {g.ids.length}</button>
          <button type="button" className="shrink-0 p-1 underline" aria-label={'移除分组 '+g.name}
            onClick={()=>update({...arrangement,groups:groups.filter(x=>x!==g)})}>移除</button>
        </div>)}
      </div>
    </details>
  </div>;
}
