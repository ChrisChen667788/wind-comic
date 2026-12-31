import {it,expect} from 'vitest';
import {readFocus,viewBox,originalPoint,pointBox,type Turn} from '@/lib/board-focus';
it('maps preview corners back to the image in all quarter turns and zoom levels',()=>{
  const original={x:0.08,y:0.15,w:0.27,h:0.25};
  expect(viewBox(original,1)).toEqual({x:0.6,y:0.08,w:0.25,h:0.27});
  expect(viewBox(original,3)).toEqual({x:0.15,y:0.65,w:0.25,h:0.27});
  for (const turn of [0,1,2,3] as Turn[])for(const z of [1,1.5,2,3])for(const width of [312,673,872]){
    const height=width*(turn%2?16/9:9/16);
    const r=viewBox(original,turn);
    const point=(x:number,y:number)=>originalPoint(((x*width*z-54)+54)/(width*z),((y*height*z+13)-13)/(height*z),turn);
    expect(pointBox(point(r.x+r.w,r.y),point(r.x,r.y+r.h))).toEqual(original);
  }
  expect(originalPoint(-9,1.8,1)).toEqual({x:1,y:1});
});
it('validates size, kind, count, boundaries and discards unrecognized properties',()=>{
  const full={kind:'subject',x:0,y:0,w:1,h:1};
  expect(readFocus([{...full,url:'ignored'}])).toEqual([full]);
  expect(readFocus([])).toEqual([]);
  for(const kind of ['subject','change','keep'])expect(readFocus([{...full,kind}])).toHaveLength(1);
  for(const value of [{w:0},{h:0.0001},{x:-1},{y:NaN},{w:'0.6'},{h:Infinity},{kind:'toString'},{x:0.2,w:0.9}])
    expect(readFocus([{...full,...value}])).toBeUndefined();
  expect(readFocus(Array(25).fill(full))).toBeUndefined();
});
