'use client';
import { useState } from 'react';
import { copyChoices,type CopyChoice,type CopyPreview } from '@/lib/copy-shot';
import { rightsUses,stateLabels,useLabels,type RightsUse } from '@/lib/asset-rights';

type Props={
  project:string;
  assetId:string;
  revision:string;
  shots:{shotNumber:number;sceneDescription?:string}[];
  to:number;
  onSaved:(shot:unknown,revision:string)=>void;
};

export function CopyShotPanel(props:Props){
  const [open,setOpen]=useState(false);
  if(props.shots.length<2)return null;
  return <div className="mt-2 text-xs leading-relaxed">
    <button type="button" aria-expanded={open} className="min-h-9 underline" onClick={()=>setOpen(!open)}>
      {open?'收起复制选项':'从其他镜头复制'}
    </button>
    {open && <ChooseFields key={props.revision + '-' + props.to} {...props}/>}
  </div>;
}

function ChooseFields({project,assetId,revision,shots,to,onSaved}:Props){
  const counts = new Map<number, number>();
  for (const shot of shots) {
    const n = shot?.shotNumber;
    if (Number.isSafeInteger(n) && n > 0) counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  const unique = (index: number) => counts.get(shots[index]?.shotNumber) === 1;
  const [from,setFrom]=useState(() => {
    const preferred = to === 0 ? 1 : to - 1;
    if (unique(preferred)) return preferred;
    return shots.findIndex((_, index) => index !== to && unique(index));
  });
  const [groups,setGroups]=useState<CopyChoice[]>(['camera']);
  const [purpose,setPurpose]=useState<RightsUse>('internal');
  const [preview,setPreview]=useState<CopyPreview>();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  if (!unique(to) || !unique(from)) return <p role="status">镜号重复或缺失，请先核对主稿中的来源镜头和目标镜头。</p>;
  function reset(){setPreview(undefined);setMessage('');}
  async function send(mode:'preview'|'apply'){
    if(busy)return;
    setBusy(true);
    setMessage('');
    try{
      const response=await fetch('/api/projects/'+encodeURIComponent(project)+'/copy-shot',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({assetId,revision,to,from,purpose,groups,mode,receipt:mode==='apply'?preview?.receipt:undefined}),
      });
      const result=await response.json();
      if(!response.ok){setPreview(undefined);setMessage(result.message || '请刷新后重试。');return;}
      if(mode==='preview')setPreview(result);
      else onSaved(result.shot,result.scriptRevision);
    }catch{setPreview(undefined);setMessage('没有收到确认。请刷新核对主稿再重试。');}
    finally{setBusy(false);}
  }
  return <fieldset disabled={busy} className="min-w-0 space-y-3 rounded-lg border border-white/15 p-3 [overflow-wrap:anywhere]">
    <legend className="px-1">复制到第 {shots[to].shotNumber} 镜</legend>
    <div className="grid min-w-0 gap-2 sm:grid-cols-2">
      <label className="min-w-0">来源镜头
        <select className="cinema-input mt-1 w-full min-w-0" value={from} onChange={e=>{setFrom(Number(e.target.value));reset();}}>
          {shots.map((s,i)=>i!==to && unique(i) && <option key={i} value={i}>第 {s.shotNumber} 镜 · {typeof s.sceneDescription==='string'?s.sceneDescription.slice(0,45):''}</option>)}
        </select>
        {counts.size < shots.length && <span className="block">已跳过镜号重复或缺失的分镜。</span>}
      </label>
      <label className="min-w-0">核对用途
        <select className="cinema-input mt-1 w-full" value={purpose} onChange={e=>{setPurpose(e.target.value as RightsUse);reset();}}>
          {rightsUses.map(u=><option value={u} key={u}>{useLabels[u]}</option>)}
        </select>
      </label>
    </div>
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      {(Object.keys(copyChoices) as CopyChoice[]).map(k=><label className="flex min-h-9 items-center gap-1" key={k}>
        <input type="checkbox" checked={groups.includes(k)} onChange={e=>{setGroups(e.target.checked?[...groups,k]:groups.filter(v=>v!==k));reset();}}/>
        {copyChoices[k]}
      </label>)}
    </div>
    <p>只复制剧本文字。保留目标镜的场景、动作、时长和独立摄影台设置。来源未填写的字段保持原样。图片、声音和授权记录都不会转移。</p>
    <button type="button" className="min-h-9 rounded border border-white/20 px-3" disabled={!groups.length} onClick={()=>send('preview')}>预览复制结果</button>
    {preview && <div className="space-y-3">
      {preview.edits.length===0 && <p>没有可复制的差异。</p>}
      {preview.edits.map(e=><div key={e.label} className="grid min-w-0 gap-2 border-t border-white/10 pt-2 sm:grid-cols-2">
        <span className="whitespace-pre-wrap opacity-75">{e.label}原值 · {e.before}</span>
        <strong className="whitespace-pre-wrap">{e.label}新值 · {e.after}</strong>
      </div>)}
      {preview.warnings.map(w=><p key={w} className="text-amber-200">{w}</p>)}
      <h4>需核对素材 · {preview.issues.length} 项</h4>
      <p>范围包括两镜及项目共用素材。请在使用这些素材前补齐登记与授权。</p>
      <ul className="max-h-48 overflow-y-auto">{preview.issues.map((r,i)=>
        <li key={i}>{r.shot?'第 '+r.shot+' 镜':'项目共用'} · {r.name} · 附件 {r.slot} · {stateLabels[r.state]}</li>)}</ul>
      {!!preview.edits.length && <button type="button" className="min-h-10 rounded border border-amber-300/50 px-3 text-amber-200"
        onClick={()=>send('apply')}>确认更新第 {shots[to].shotNumber} 镜</button>}
    </div>}
    <p role="status">{busy?'正在核对…':message}</p>
  </fieldset>;
}
