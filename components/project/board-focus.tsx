'use client';
import {useRef,useState,type PointerEvent} from 'react';
import {focusLabels,originalPoint,pointBox,readFocus,viewBox,type FocusKind,type FocusBox,type Turn} from '@/lib/board-focus';
import type {BoardNote,ProofBoard} from '@/lib/board-proof';

const color={subject:'#67e8f9',keep:'#86efac',change:'#fdba74'};
type Props={project:string;board:ProofBoard;editable:boolean;onSave:(note:BoardNote)=>void};

export function BoardFocus(props:Props){
  const [open,setOpen]=useState(false);
  return <>
    <button type="button" className="my-1 min-h-8 px-1 text-xs underline" onClick={()=>setOpen(true)}>
      焦点区域 · {props.board.boardNote?.focus?.length??0}
    </button>
    {open&&<FocusEditor {...props} close={()=>setOpen(false)}/>}
  </>;
}

function FocusEditor({project,board,editable,onSave,close}:Props&{close:()=>void}){
  const ref=useRef<HTMLDialogElement|null>(null);
  const [boxes,setBoxes]=useState<FocusBox[]>(()=>board.boardNote?.focus??[]);
  const [size,setSize]=useState<{w:number;h:number}>();
  const [kind,setKind]=useState<FocusKind>('subject');
  const [pan,setPan]=useState(false);
  const drag=useRef<{id:number;x:number;y:number;left:number;top:number}|undefined>(undefined);
  const [turn,rotate]=useState<Turn>(0);
  const [zoom,setZoom]=useState(1);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [draft,setDraft]=useState<FocusBox>();
  const pointer=useRef<{id:number;start:{x:number;y:number}}|undefined>(undefined);
  const dirty=JSON.stringify(boxes)!==JSON.stringify(board.boardNote?.focus??[]);
  const control='min-h-9 rounded border border-white/20 px-2 aria-pressed:bg-white/15 disabled:opacity-50';
  function dismiss(){
    if(busy||dirty&&!window.confirm('放弃未保存的区域标注？'))return;
    ref.current?.close();close();
  }
  function locate(e:PointerEvent<HTMLDivElement>){
    const b=e.currentTarget.getBoundingClientRect();
    return originalPoint((e.clientX-b.left)/b.width,(e.clientY-b.top)/b.height,turn);
  }
  function stop(){drag.current=undefined;pointer.current=undefined;setDraft(undefined);}
  function draw(e:PointerEvent<HTMLDivElement>,end=false){
    const start=drag.current,view=e.currentTarget.parentElement;
    if(start&&e.pointerId===start.id&&view){
      view.scrollLeft=start.left+start.x-e.clientX;
      view.scrollTop=start.top+start.y-e.clientY;
      if(end)stop();
      return;
    }
    if(!pointer.current||e.pointerId!==pointer.current.id)return;
    const box={kind,...pointBox(pointer.current.start,locate(e))};
    if(!end){setDraft(box);return;}
    stop();
    if(!readFocus([box])){setError('请拖出一个更大的区域。');return;}
    setBoxes(old=>[...old,box]);
  }
  async function save(){
    if(busy||!editable||!dirty)return;
    setBusy(true);
    try{
      const r=await fetch('/api/projects/'+encodeURIComponent(project)+'/board-notes',{method:'PATCH',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({id:board.id,number:board.shotNumber,
          revision:board.boardNote?.revision,focus:boxes})});
      const data=await r.json();
      if(!r.ok||!data?.revision||!readFocus(data.focus)){setError(data?.message||'请核对标注后重试。');return;}
      ref.current?.close();onSave(data);close();
    }catch{setError('无法确认保存结果。请刷新后检查。');}
    finally{setBusy(false);}
  }
  const quarter=turn%2===1;
  const aspect=size?(quarter?size.h/size.w:size.w/size.h):1;
  return <dialog ref={el=>{ref.current=el;if(el&&!el.open)el.showModal();}}
    onCancel={e=>{e.preventDefault();dismiss();}} aria-label={'第 '+board.shotNumber+' 镜焦点区域'}
    className="m-auto max-h-[94dvh] w-[min(94vw,900px)] overflow-y-auto rounded-xl border border-white/20 bg-[#19181b] p-4 text-left text-xs leading-relaxed text-white backdrop:bg-black/75">
    <div className="mb-3 flex items-center justify-between">
      <h3 className="text-sm">第 {board.shotNumber} 镜 · 焦点区域</h3>
      <button type="button" className={control} onClick={dismiss} disabled={busy}>关闭</button>
    </div>
    <div className="mb-3 flex flex-wrap gap-2">
      {editable&&<button type="button" className={control} disabled={busy} aria-pressed={pan}
        onClick={()=>{stop();setPan(true);}}>移动画面</button>}
      {editable&&(Object.keys(focusLabels) as FocusKind[]).map(k=><button type="button" key={k} disabled={busy}
        className={control} aria-pressed={!pan&&kind===k} style={{color:color[k]}} onClick={()=>{stop();setPan(false);setKind(k);}}>{focusLabels[k]}</button>)}
      <button type="button" className={control} onClick={()=>{stop();rotate(((turn+1)%4) as Turn);}}>顺时针旋转 90°</button>
      <label>缩放 <select value={zoom} className="cinema-input" onChange={e=>{stop();setZoom(Number(e.target.value));}}>
        {[1,1.5,2,3].map(n=><option key={n} value={n}>{n*100}%</option>)}</select></label>
    </div>
    <p>{editable?(pan?'拖动画面查看细节。选择主体、保留或修改后可继续画框。':'在图上拖框，选「移动画面」可平移。最多 24 个区域，可按原图百分比微调。'):'当前为只读模式。'} 标注用于审片，不会修改原图。</p>
    <div tabIndex={0} role="region" aria-label="原图预览" className="my-3 max-h-[52vh] overflow-auto bg-black/50">
      <div className="relative mx-auto select-none" data-focus-plane=""
        style={{width:zoom*100+'%',aspectRatio:aspect,touchAction:editable&&!pan?'none':'auto',cursor:pan?'grab':editable?'crosshair':'default'}}
        onPointerDown={e=>{
          if(!size||!editable||busy||e.button!==0||!e.isPrimary||pointer.current||drag.current)return;
          if(pan){
            // Native touch scrolling keeps momentum and zoom. Mouse and pen drag the viewport.
            const view=e.currentTarget.parentElement;
            if(e.pointerType==='touch'||!view)return;
            drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,left:view.scrollLeft,top:view.scrollTop};
            e.currentTarget.setPointerCapture(e.pointerId);
            return;
          }
          if(boxes.length>=24){setError('最多标注 24 个区域。');return;}
          setError('');e.currentTarget.setPointerCapture(e.pointerId);
          pointer.current={id:e.pointerId,start:locate(e)};
        }}
        onPointerMove={e=>draw(e)} onPointerUp={e=>draw(e,true)} onPointerCancel={stop} onLostPointerCapture={stop}>
        <img src={board.mediaUrls?.[0]} alt="标注原图" draggable={false} referrerPolicy="no-referrer"
          onLoad={e=>setSize({w:e.currentTarget.naturalWidth,h:e.currentTarget.naturalHeight})}
          onError={()=>{setSize(undefined);setError('原图加载失败，请重新打开。');}}
          className="pointer-events-none absolute left-1/2 top-1/2 max-w-none"
          style={{visibility:size?'visible':'hidden',width:quarter?100/aspect+'%':'100%',height:quarter?100*aspect+'%':'100%',
            transform:'translate(-50%, -50%) rotate('+turn*90+'deg)'}}/>
        {(draft?[...boxes,draft]:boxes).map((box,i)=>{
          const r=viewBox(box,turn);
          return <div key={i} className="pointer-events-none absolute border-2" style={{borderColor:color[box.kind],
            top:r.y*100+'%',left:r.x*100+'%',width:r.w*100+'%',height:r.h*100+'%'}}>
            <span className="inline-block whitespace-nowrap bg-black/80 px-1" style={{color:color[box.kind]}}>{r.w<0.17?'':focusLabels[box.kind]+' '}{i+1}</span>
          </div>;
        })}
      </div>
    </div>
    <fieldset disabled={!editable||busy} className="space-y-2">
      {boxes.map((b,i)=><div key={i} className="grid grid-cols-2 items-center gap-2 rounded-lg border border-white/10 p-2 sm:grid-cols-4">
        <strong className="sm:col-span-3" style={{color:color[b.kind]}}>{focusLabels[b.kind]} {i+1}</strong>
        {editable&&<button type="button" className={control} onClick={()=>setBoxes(boxes.filter((_,n)=>i!==n))}>移除区域 {i+1}</button>}
        {(['x','y','w','h'] as const).map((field,j)=>{
          const label=['左','上','宽','高'][j];
          const cap=1-b[(['w','h','x','y'] as const)[j]];
          return <label key={field} className="flex min-w-0 items-center gap-1 whitespace-nowrap">{label} <input aria-label={'区域 '+(i+1)+' '+label} type="number" min={j<2?0:0.1} max={+(cap*100).toFixed(4)}
            className="cinema-input min-w-0 flex-1 !px-1" step={0.1} value={+(b[field]*100).toFixed(4)}
            onChange={e=>{
              const n=e.target.valueAsNumber/100;
              const updated=readFocus(boxes.map((v,index)=>i===index?{...v,[field]:n}:v));
              if(updated){setError('');setBoxes(updated);}else setError('调整后区域超出原图，已保留原值。');
            }}/> %</label>;
        })}

      </div>)}
      {editable&&<div className="flex gap-2">
        <button type="button" className={control} disabled={pan||!size||boxes.length>=24} onClick={()=>
          setBoxes([...boxes,{kind,x:0.25,y:0.25,w:0.5,h:0.5}])}>添加居中框</button>
        <button type="button" className={control} disabled={!dirty||!size||!!draft} onClick={save}>保存区域</button>
      </div>}
    </fieldset>
    {error&&<p role="alert" className="mt-2 text-amber-200">{error}</p>}
  </dialog>;
}
