'use client';

import { ShotThumbnail } from '@/components/project/shot-thumbnail';

import {useState} from 'react';
import {boardLabels,blockedLabel,type BoardCheck,type BoardDecision} from '@/lib/board-lock';

const pending=(video:BoardCheck['videos'][number])=>!video.blocked&&!video.reviewed;
type Props={
  project:string;
  editable:boolean;
  onSaved:(before:BoardCheck,next:BoardCheck)=>void;
};
function Action({check,video,project,editable,onSaved}:Props & {check:BoardCheck;video?:string}){
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const clip=video?check.videos.find(v=>v.id===video):null;
  if(!editable||clip?.blocked||check.state==='missing'||(video&&(!clip||check.state!=='locked')))return null;
  if(!check.revision)return <span>主稿已修改，请刷新项目后核对。</span>;
  const action:BoardDecision=clip?(clip.reviewed?'return':'approve'):check.state==='locked'?'unlock':'lock';
  const labels={approve:'复核通过',return:'退回复核',lock:'锁定当前分镜',unlock:'解锁此镜'};
  async function submit(){
    setBusy(true);setMessage('');
    try{
      const r=await fetch('/api/projects/'+encodeURIComponent(project)+'/board-lock',{
        method:'PATCH',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({number:check.number,revision:check.revision,action,video}),
      });
      if(!r.ok){
        setMessage(r.status===409?'状态有变化，请刷新项目后再核对。':'保存失败，请检查编辑权限。');
        return;
      }
      const next:BoardCheck=await r.json();
      if(next.number!==check.number||next.board!==check.board||!next.revision)throw new Error();
      onSaved(check,next);
    }catch{setMessage('无法确认保存结果，请刷新项目。');}
    finally{setBusy(false);}
  }
  return <>
    <button type="button" className="rounded border px-3 py-2" disabled={busy}
      aria-label={'第 '+check.number+' 镜'+labels[action]} onClick={submit}>
      {busy?'正在保存…':labels[action]}
    </button>
    {message&&<span role="alert">{message}</span>}
  </>;
}

export function BoardLocks({checks,images,openVideo,...props}:Props & {
  checks:BoardCheck[];
  images:Map<string,string>;
  openVideo:(id:string)=>void;
}){
  const [only,setOnly]=useState(false);
  if(!checks.length)return null;
  const videos=checks.flatMap(c=>c.videos);
  const remaining=videos.filter(pending).length;
  const blocked=videos.filter(video=>video.blocked).length;
  const filtered=only?checks.filter(c=>c.videos.some(pending)):checks;
  return <details className="cinema-card-hi mb-3 p-3 text-xs">
    <summary className="cursor-pointer py-2">分镜锁定清单 · 已锁 {checks.filter(c=>c.state==='locked').length} / {checks.length} 镜 · {remaining} 条视频待复核{blocked>0?' · '+blocked+' 条暂不可复核':''}</summary>
    <p className="my-2 leading-relaxed">锁定后逐条查看视频并确认。解锁或更换分镜会清除本镜的通过状态。锁定记录审片结论，仍可编辑，不会发起重渲。</p>
    <label className="flex gap-2 py-2"><input type="checkbox" checked={only} onChange={e=>setOnly(e.target.checked)}/>只看有待复核视频的镜头</label>
    {!filtered.length&&<p role="status">当前没有待复核的视频。</p>}
    <ol className="max-h-96 overflow-y-auto">
      {filtered.map(c=><li key={c.number} className="flex flex-wrap items-center gap-3 border-t py-3">
        {c.board&&images.get(c.board)&&<ShotThumbnail src={images.get(c.board)!} alt={'第 '+c.number+' 镜'}
          className="h-14 w-20 object-contain" />}
        <span>第 {c.number} 镜 · {c.board?'v'+c.version+' · ':''}{boardLabels[c.state]}</span>
        <Action {...props} check={c}/>
        {c.videos.map((v,i)=><button type="button" key={v.id} className="py-2 underline" onClick={()=>openVideo(v.id)}>
          视频 {i+1} · {v.blocked?blockedLabel[v.blocked]:v.reviewed?'已通过':'待复核'}
        </button>)}
      </li>)}
    </ol>
  </details>;
}

export function ClipDecision({check,video,playable,...props}:Props & {check?:BoardCheck;video:string;playable:boolean}){
  const clip=check?.videos.find(v=>v.id===video);
  if(!check||!clip)return null;
  if(clip.blocked)return <p className="px-3 pb-3 text-xs">{blockedLabel[clip.blocked]} · 暂不可复核</p>;
  return <div className="flex flex-wrap items-center gap-2 px-3 pb-3 text-xs">
    <span>{clip.reviewed?'视频复核已通过':'视频待复核'} · {boardLabels[check.state]}</span>
    {playable?<Action {...props} check={check} video={video}/>:<span>缺少可播放视频</span>}
  </div>;
}
