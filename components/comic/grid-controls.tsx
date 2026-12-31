'use client';
import { useState,useRef,useEffect } from 'react';
import { buildGrid, gridPanels, moveCut, parseGrid, type Grid } from '@/lib/comic-grid';

type Props={width:number;height:number;grid?:Grid;busy:boolean;onChange:(g:Grid)=>void};

export function GridControls({width,height,grid,busy,onChange}:Props){
  const [rows,setRows]=useState(2),[cols,setCols]=useState(2);
  const [message,setMessage]=useState('');
  const [loading,setLoading]=useState(false);
  const loadId=useRef(0);
  useEffect(()=>()=>{loadId.current++;},[busy]);
  const pending=buildGrid(width,height,rows,cols);
  const button='min-h-10 rounded border border-white/20 px-2 disabled:opacity-50 aria-pressed:border-amber-300/70 aria-pressed:bg-amber-300/10 aria-pressed:text-amber-200';
  function replace(g:Grid){
    if(grid?.bubbles.some(r=>r.some(Boolean))&&!window.confirm('替换分格会清除当前气泡，请先保存。确定替换？'))return;
    setMessage('');
    onChange(g);
  }
  function save(){
    const file=new Blob([JSON.stringify(grid,null,2)],{type:'application/json'});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(file);
    a.download='comic-grid.json';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  async function load(file:File){
    const token=++loadId.current;
    setLoading(true);
    try{
      if(file.size>512*1024)throw Error();
      const g=parseGrid(JSON.parse(await file.text()),width,height);
      if(!g)throw Error();
      if(loadId.current===token)replace(g);
    }catch{if(loadId.current===token)setMessage('无法读取。请检查原图尺寸、分格和气泡内容。');}
    finally{setLoading(false);}
  }
  function cuts(values:number[],limit:number,row?:number){
    return values.map((v,i)=>{
      const label=(row===undefined?'行边界':'第 '+(row+1)+' 行列边界')+' '+(i+1);
      return <label key={label} className="block">
        {label} · {v} px
        <input className="block h-8 w-full accent-[#E8C547]" type="range" aria-label={label}
          min={(values[i-1]??0)+1} max={(values[i+1]??limit)-1} value={v}
          onChange={e=>onChange(moveCut(grid!,i,Number(e.currentTarget.value),row))}/>
      </label>;
    });
  }
  return <fieldset disabled={busy||loading} className="min-w-0 space-y-3 border-t border-white/10 pt-3 text-xs leading-relaxed">
    <legend className="px-1">手动分格 · {width} × {height} px</legend>
    <div className="flex flex-wrap items-center gap-2">
      <label>行数 <input className="cinema-input w-16" type="number" min={1} max={30} value={rows||''} onChange={e=>setRows(Number(e.target.value))}/></label>
      <label>列数 <input className="cinema-input w-16" type="number" min={1} max={30} value={cols||''} onChange={e=>setCols(Number(e.target.value))}/></label>
      <button type="button" className={button} disabled={!pending} onClick={()=>pending&&replace(pending)}>应用网格</button>
    </div>
    {!pending && <p>请输入正整数，最多 30 格。每格宽高至少 1 像素。</p>}
    <label className="block">载入已保存分格
      <input type="file" accept=".json" className="mt-1 block w-full min-w-0 file:mr-2 file:rounded-md file:bg-white/10 file:px-2 file:py-2" onChange={e=>{
        const file=e.target.files?.[0];e.target.value='';if(file)void load(file);
      }}/>
    </label>
    <p className="opacity-70">存档含边界、顺序和手录气泡，不含原图。读取时校验尺寸，同尺寸的原稿请自行核对。</p>
    {message && <p role="alert">{message}</p>}
    {grid && <>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} aria-pressed={!grid.rtl} onClick={()=>onChange({...grid,rtl:false})}>从左到右</button>
        <button type="button" className={button} aria-pressed={grid.rtl} onClick={()=>onChange({...grid,rtl:true})}>从右到左</button>
        <button type="button" className={button} onClick={save}>保存分格</button>
      </div>
      <p>当前顺序 · {grid.rtl?'从右到左':'从左到右'}，逐行向下。调整滑块或用方向键微调。</p>
      <div className="max-h-56 overflow-y-auto">{cuts(grid.ys,grid.h)}
        {grid.xs.map((xs,r)=><div key={r}>{cuts(xs,grid.w,r)}</div>)}
      </div>
      <div className="max-h-64 space-y-2 overflow-y-auto">{gridPanels(grid).map(({row,col},i)=>
        <label key={row+'-'+col} className="block">第 {i+1} 格气泡 · 原图 {row+1} 行 {col+1} 列
          <textarea className="cinema-input block w-full" rows={2} maxLength={2000}
            value={grid.bubbles[row][col]} placeholder="每行一个气泡"
            onChange={e=>{
              const bubbles=grid.bubbles.map(r=>r.slice());
              bubbles[row][col]=e.currentTarget.value;
              onChange({...grid,bubbles});
            }}/>
        </label>)}</div>
    </>}
  </fieldset>;
}
