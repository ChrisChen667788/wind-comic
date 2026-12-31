import { CANVAS_COORD_LIMIT, type CanvasPositions } from './canvas-layout';

export type CanvasItem = {
  id: string;
  position: { x: number; y: number };
  measured?: {width?:number; height?:number};
  selected?: boolean;
};

export interface SelectionGroup {
  name: string;
  ids: string[];
}

export type Arrangement = { locked: string[]; groups: SelectionGroup[] };
export type Snapshot = Arrangement & {positions: CanvasPositions};

export function snapshot(items: CanvasItem[], state: Arrangement): Snapshot {
  const positions=Object.fromEntries(items.map(row=>[row.id,{...row.position}]));
  return {...state,positions};
}

// The flow library may include locked items in selection drags. Keep their last positions.
export function moveUnlocked<T extends CanvasItem>(items:T[], moved:CanvasItem[], locked:string[]):T[] {
  const changes=new Map(moved.filter(item=>!locked.includes(item.id)).map(item=>[item.id,item.position]));
  return items.map(item=>changes.has(item.id)?{...item,position:changes.get(item.id)!}:item);
}

export function alignSelection<T extends CanvasItem>(items:T[], locked:string[], axis:'row'|'column'):T[] | undefined {
  const free=items.filter(i=>i.selected&&!locked.includes(i.id));
  if(free.length<2)return;
  const primary=axis==='row'?'x':'y';
  const cross=axis==='row'?'y':'x';
  const size=axis==='row'?'width':'height';
  const crossSize=axis==='row'?'height':'width';
  const span=(item:CanvasItem,key:'width'|'height')=>{
    const value=item.measured?.[key];
    return value && Number.isFinite(value) && value>0 ? value : 400;
  };
  const fixed=items.filter(row=>!row.selected||locked.includes(row.id))
    .sort((a,b)=>a.position[primary]-b.position[primary]);
  const guide=Math.min(...free.map(i=>i.position[cross]));
  free.sort((a,b)=>a.position[primary]-b.position[primary]||a.position[cross]-b.position[cross]);
  let cursor=free[0].position[primary];
  const moved:CanvasItem[]=[];
  for(const row of free){
    let first=Math.max(cursor,row.position[primary]);
    // Other nodes keep their positions, including locked members of the selection.
    for(const block of fixed){
      const start=block.position[primary];
      if(first+span(row,size)<=start)break;
      const edge=start+span(block,size);
      if(first>=edge || guide>=block.position[cross]+span(block,crossSize)
          || guide+span(row,crossSize)<=block.position[cross])continue;
      first=edge+36;
    }
    if(!Number.isFinite(first)||!Number.isFinite(guide)||Math.max(Math.abs(first),Math.abs(guide))>CANVAS_COORD_LIMIT)return;
    const position={...row.position,[primary]:first,[cross]:guide};
    moved.push({id:row.id,position});
    cursor=first+span(row,size)+36;
  }
  return moveUnlocked(items,moved,locked);
}
