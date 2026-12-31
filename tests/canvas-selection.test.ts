import {expect,it} from 'vitest';
import {alignSelection, moveUnlocked, snapshot} from '@/lib/canvas-selection';

const nodes = [0,1,2,3].map((i)=>({
  id:'n'+i, selected:i!==3, data:{dependsOn:i?['n'+(i-1)]:[]},
  position:{x:i*15,y:-100*i}, measured:{width:200,height:250},
}));
it.each(['row','column'] as const)('aligns along %s without overlapping, changing dependencies or moving locked nodes', axis=>{
  const before=structuredClone(nodes);
  const next=alignSelection(nodes,['n1'],axis)!;
  expect(next[1]).toBe(nodes[1]);
  expect(next[3]).toBe(nodes[3]);
  expect(nodes).toEqual(before);
  expect(next.map(n=>n.data)).toEqual(before.map(n=>n.data));
  const primary=axis==='row'?'x':'y';
  const cross=axis==='row'?'y':'x';
  expect(next[0].position[cross]).toBe(next[2].position[cross]);
  expect(Math.abs(next[0].position[primary]-next[2].position[primary])).toBeGreaterThan(axis==='row'?200:250);
});
it('keeps the original drag origin and ignores movements of locked nodes',()=>{
  const state={locked:['n2'],groups:[{name:'cast',ids:['n1','n2']}]};
  const before=snapshot(nodes,state);
  const next=moveUnlocked(nodes,nodes.map(n=>({...n,position:{x:20,y:20}})),state.locked);
  expect(next[2]).toEqual(nodes[2]);
  expect(next[1].position).toEqual({x:20,y:20});
  expect(before.positions.n1).toEqual({x:15,y:-100});
  expect(before.positions.n1).not.toBe(nodes[1].position);
});
it('rejects out-of-bounds alignment and too few movable items',()=>{
  expect(alignSelection(nodes,['n0','n1'],'row')).toBeUndefined();
  expect(alignSelection(nodes.map(n=>({...n,position:{x:99999,y:0}})),[],'row')).toBeUndefined();
});


it.each(['row','column'] as const)('routes a %s around both a locked and an unselected card',axis=>{
  const card=(id:string,along:number,across:number,selected=true)=>({
    id,selected,measured:{width:100,height:100},
    position:axis==='row'?{x:along,y:across}:{x:across,y:along},
  });
  const group=[card('b',150,140),card('unselected',270,10,false),
    card('a',0,0),card('lock',145,0),card('elsewhere',410,180,false)];
  const saved=structuredClone(group);
  const result=alignSelection(group,['lock'],axis)!;
  const primary=axis==='row'?'x':'y';
  const cross=axis==='row'?'y':'x';
  expect(result[0].position[primary]).toBe(406);
  expect(result[0].position[cross]).toBe(0);
  expect(result[2].position[primary]).toBe(0);
  for(const i of [1,3,4])expect(result[i]).toBe(group[i]);
  expect(group).toEqual(saved);
});
