import type { Panel } from './comic-panels';

export type Grid={version:1;w:number;h:number;rtl:boolean;ys:number[];xs:number[][];bubbles:string[][]};
export const maxComicCells=30;
const splits=(size:number,n:number)=>Array.from({length:n-1},(_,i)=>Math.round((i+1)*size/n));
export function buildGrid(w:number,h:number,rows:number,cols:number):Grid | undefined{
  if(![w,h,rows,cols].every(n=>Number.isSafeInteger(n)&&n>0)||rows>h||cols>w||rows*cols>maxComicCells)return;
  return {version:1,w,h,rtl:false,ys:splits(h,rows),xs:Array.from({length:rows},()=>splits(w,cols)),
    bubbles:Array.from({length:rows},()=>Array(cols).fill(''))};
}

function validCuts(values:unknown,limit:number):values is number[]{
  return Array.isArray(values)&&values.length<maxComicCells&&values.every((v,i)=>Number.isSafeInteger(v)&&v>(i===0?0:values[i-1])&&v<limit);
}

/** Geometry is in oriented source pixels. Never deserialize filenames or image addresses. */
export function parseGrid(raw:unknown,w:number,h:number):Grid|undefined{
  const g=raw as Grid;
  if(g?.version!==1||g.w!==w||g.h!==h||typeof g.rtl!=='boolean'||!validCuts(g.ys,h)||
      !Array.isArray(g.xs)||g.xs.length!==g.ys.length+1||
      !g.xs.every(xs=>validCuts(xs,w))||g.xs.reduce((n,xs)=>n+xs.length+1,0)>maxComicCells)return;
  const texts=g.bubbles ?? g.xs.map(xs=>Array(xs.length+1).fill(''));
  if(!Array.isArray(texts)||texts.length!==g.xs.length||
     !texts.every((row,i)=>Array.isArray(row)&&row.length===g.xs[i].length+1&&row.every(t=>typeof t==='string'&&t.length<=2000)))return;
  return {version:1,w,h,rtl:g.rtl,ys:g.ys,xs:g.xs,bubbles:texts};
}

export function moveCut(g:Grid,index:number,px:number,row?:number){
  const values=row===undefined?g.ys:g.xs[row];
  const limit=row===undefined?g.h:g.w;
  if(!values||!Number.isSafeInteger(px)||values[index]===undefined||px<=(values[index-1]??0)||px>=(values[index+1]??limit))return g;
  const cuts=values.slice();
  cuts[index]=px;
  return row===undefined?{...g,ys:cuts}:{...g,xs:g.xs.map((xs,i)=>i===row?cuts:xs)};
}
export function gridPanels(g:Grid):Panel[]{
  return g.xs.flatMap((cuts,row)=>{
    const y=g.ys[row-1]??0;
    const h=(g.ys[row]??g.h)-y;
    const cells=[...cuts,g.w].map((edge,col)=>{
      const x=cuts[col-1]??0;
      return {row,col,x,y,w:edge-x,h};
    });
    return g.rtl?cells.reverse():cells;
  });
}

export function gridGeometry(g:Grid){
  const {w,h,rtl,xs,ys,version}=g;
  return {w,h,rtl,xs,ys,version};
}
