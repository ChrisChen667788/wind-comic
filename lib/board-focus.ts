export const focusLabels={subject:'主体',keep:'保留',change:'修改'};
export type FocusKind=keyof typeof focusLabels;
export type Box={x:number;y:number;w:number;h:number};
export type FocusBox=Box&{kind:FocusKind};
export type Turn=0|1|2|3;
type Point={x:number;y:number};
const unit=(n:number)=>Math.round(Math.max(0,Math.min(1,n))*1e6)/1e6;
export function originalPoint(u:number,v:number,turn:Turn):Point{
  const x=unit(u),y=unit(v);
  switch(turn){
    case 0:return {x,y};
    case 1:return {x:y,y:unit(1-x)};
    case 2:return {x:unit(1-x),y:unit(1-y)};
    case 3:return {x:unit(1-y),y:x};
  }
}
export function pointBox(p:Point,q:Point):Box{
  return {x:Math.min(p.x,q.x),y:Math.min(p.y,q.y),w:unit(Math.abs(p.x-q.x)),h:unit(Math.abs(p.y-q.y))};
}
export function viewBox(box:Box,turn:Turn):Box{
  const invert=((4-turn)%4) as Turn;
  return pointBox(originalPoint(box.x,box.y,invert),originalPoint(box.x+box.w,box.y+box.h,invert));
}
export function readFocus(raw:unknown):FocusBox[]|undefined{
  if(!Array.isArray(raw)||raw.length>24)return;
  const out:FocusBox[]=[];
  for(const b of raw){
    if(!b||typeof b.kind!=='string'||!Object.hasOwn(focusLabels,b.kind)||
       ![b.x,b.y,b.w,b.h].every(v=>Number.isFinite(v)&&v>=0&&v<=1)||
       b.w<0.001||b.h<0.001||b.x+b.w>1.00000001||b.y+b.h>1.00000001)return;
    out.push({kind:b.kind,x:b.x,y:b.y,w:b.w,h:b.h});
  }
  return out;
}
