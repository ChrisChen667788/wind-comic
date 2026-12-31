'use client';
import { useState } from 'react';
import { firstMismatch,parseProof,proofLabels,suggestedProof,type ProofKind,type ProofBoard,type ProofLine,type BoardNote } from '@/lib/board-proof';

type Props={
  project:string;boards:ProofBoard[];
  scripts:Map<number,{dialogue?:string;onScreenText?:string}>;
  editable:boolean;onSave:(id:string,note:BoardNote)=>void;
};

export function BoardProof(props:Props) {
  return <ProofPanel key={JSON.stringify([props.project,props.editable])} {...props}/>;
}

function ProofPanel({project,boards,scripts,editable,onSave}:Props){
  const [drafts,setDrafts]=useState(new Map<string, ProofLine[]>());
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [onlyReturned,setOnlyReturned]=useState(false);
  const [target,setTarget]=useState<string>();
  const available=boards.filter(b=>b.boardNote&&b.shotNumber>0);
  const returned=available.filter(b=>b.boardNote?.proof?.returned);
  const rows=onlyReturned?returned:available;
  const board=rows.find(b=>b.id===target)??rows[0];
  if(!available.length)return null;
  const draftId = board ? JSON.stringify([board.id,board.boardNote!.proofRevision ?? board.boardNote!.revision]) : '';
  const updateDraft = (lines?: ProofLine[]) => {
    setDrafts(current => {
      const next = new Map(current);
      if (lines) next.set(draftId,lines);
      else next.delete(draftId);
      return next;
    });
  };
  return <details onToggle={e=>setOpen(e.currentTarget.open)} className="cinema-card mb-4 p-3 text-xs leading-relaxed">
    <summary className="cursor-pointer">文字校样 · 已退回 {returned.length} 镜</summary>
    {(open||busy)&&<>
      <p className="mt-2 opacity-75">对照成图手录可见文字。画面中没有的字可留空，后期字幕无需校样。保存和退回都不会自动重画。</p>
      <label className="flex min-h-10 items-center gap-2"><input type="checkbox" disabled={busy} checked={onlyReturned} onChange={e=>setOnlyReturned(e.target.checked)}/>只看已退回</label>
      <div className="flex max-h-36 flex-wrap gap-2 overflow-auto py-1">{rows.map(b=>{
        const proof=b.boardNote?.proof;
        const lines=proof?.lines??suggestedProof(b,scripts.get(b.shotNumber));
        return <button type="button" key={b.id} aria-pressed={board?.id===b.id}
          className="min-h-9 rounded border border-white/20 px-2 aria-pressed:border-amber-300 aria-pressed:text-amber-200"
          disabled={busy} onClick={()=>setTarget(b.id)}>第 {b.shotNumber} 镜 · {proof?.returned?'已退回':!proof||!lines.length?'待校样':
            lines.some(l=>firstMismatch(l.expected,l.observed))?'有差异':'已核对'}</button>;
      })}</div>
      {board?<ProofEditor key={draftId} busy={busy} setBusy={setBusy} draft={drafts.get(draftId)} updateDraft={updateDraft} project={project} board={board}
        script={scripts.get(board.shotNumber)} editable={editable} onSave={note=>{updateDraft();onSave(board.id,note);}}/>:<p>没有已退回的镜头。</p>}
    </>}
  </details>;
}

function ProofEditor({project,board,script,editable,onSave,draft,updateDraft,busy,setBusy}:{
  busy:boolean; setBusy:(busy:boolean)=>void;
  draft?: ProofLine[]; updateDraft:(lines?:ProofLine[])=>void;
  project:string;board:ProofBoard;script?:{dialogue?:string;onScreenText?:string};editable:boolean;onSave:(note:BoardNote)=>void;
}){
  const lines = draft ?? board.boardNote?.proof?.lines ?? suggestedProof(board,script);
  function setLines(next: ProofLine[]) {
    setError('');
    updateDraft(next);
  }
  const [error,setError]=useState('');
  const differs=lines.some(l=>firstMismatch(l.expected,l.observed));
  const update=(i:number,fields:Partial<ProofLine>)=>setLines(lines.map((l,j)=>j===i?{...l,...fields}:l));
  const add=(kind:ProofKind,expected='')=>setLines([...lines,{kind,expected,observed:''}]);
  async function save(returned:boolean){
    if(!editable||busy)return;
    if(!parseProof({lines,returned})){setError('请填写期望文字，移除空行。');return;}
    setBusy(true);
    try{
      const response=await fetch('/api/projects/'+encodeURIComponent(project)+'/board-notes',{
        method:'PATCH',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:board.id,number:board.shotNumber,revision:board.boardNote!.revision,proof:{lines,returned}}),
      });
      const result=await response.json();
      if(!response.ok||!result.revision)setError(result?.message||'无法保存校样。');
      else onSave(result);
    }catch{setError('保存结果待确认，请先核对网络和已保存的校样。');}
    finally{setBusy(false);}
  }
  const button='whitespace-nowrap rounded border border-white/15 px-2 min-h-9 disabled:opacity-50';
  const dialogue=typeof script?.dialogue==='string'?script.dialogue:'';
  return <div className="mt-3 grid min-w-0 gap-3 md:grid-cols-2">
    <div>{board.mediaUrls?.[0]?<img className="mx-auto max-h-96 max-w-full object-contain" referrerPolicy="no-referrer"
      src={board.mediaUrls[0]} alt={'第 '+board.shotNumber+' 镜校样'}/>:<p>当前镜头缺少成图。</p>}
      <p className="mt-2 [overflow-wrap:anywhere]">剧本对白 · {dialogue||'无'}</p>
      <p>切换镜头或收起校样会暂存文字。离开分镜页、换图或刷新前请先保存。</p>
    </div>
    <fieldset disabled={busy||!editable} className="min-w-0 space-y-3">
      <legend className="mb-2">第 {board.shotNumber} 镜的文字</legend>
      {lines.map((l,i)=>{
        const diff=firstMismatch(l.expected,l.observed);
        return <div key={i} className="space-y-2 rounded border border-white/10 p-2">
          <div className="flex justify-between">
            <select className="cinema-input min-w-0 max-w-[60%]" aria-label={'第 '+(i+1)+' 项类型'} value={l.kind} onChange={e=>update(i,{kind:e.target.value as ProofKind})}>
              {Object.entries(proofLabels).map(([k,label])=><option key={k} value={k}>{label}</option>)}
            </select>
            <button type="button" className={button} onClick={()=>setLines(lines.filter((_,j)=>i!==j))}>移除此项</button>
          </div>
          <label className="block">期望文字<textarea aria-label="期望文字" maxLength={2000} className="cinema-input block w-full" rows={2} value={l.expected}
            onChange={e=>update(i,{expected:e.target.value})}/></label>
          <label className="block">成图文字<textarea aria-label="成图文字" maxLength={2000} className="cinema-input block w-full" rows={2} value={l.observed}
            onChange={e=>update(i,{observed:e.target.value})}/></label>
          <p role="status" className="whitespace-pre-wrap text-amber-200">{!l.expected.trim()?'请填写期望文字':diff?
            '第 '+diff.index+' 个字符不同，应为「'+diff.expected+'」，成图是「'+diff.observed+'」':'文字一致'}</p>
        </div>;
      })}
      {editable&&<div className="flex flex-wrap gap-2">
        {(Object.keys(proofLabels) as ProofKind[]).map(k=><button type="button" key={k} className={button}
          disabled={lines.length>=16} onClick={()=>add(k,k==='dialogue'&&dialogue.length<=2000?dialogue:'')}>添加{proofLabels[k]}</button>)}
        <button type="button" className={button} disabled={!!board.boardNote?.proof?.returned&&differs} onClick={()=>save(false)}>
          {board.boardNote?.proof?.returned?'保存并解除退回':'保存校样'}</button>
        <button type="button" className={button+' text-amber-300'} disabled={!differs} onClick={()=>save(true)}>退回第 {board.shotNumber} 镜</button>
      </div>}
      {draft && <button type="button" className={button} onClick={()=>{setError('');updateDraft();}}>放弃本镜草稿</button>}
      {error&&<p role="alert">{error}</p>}
    </fieldset>
  </div>;
}
