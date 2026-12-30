'use client';

import { useState } from 'react';
import { frameSize, projectScene, type StageScene, type StageCamera } from '@/lib/stage-blocking';
import { compareLens } from '@/lib/stage-lens-board';
import { projectProps } from '@/lib/stage-props';

function Diagram({scene, target}: {scene: StageScene; target: string}) {
  const {width, height} = frameSize(scene.aspect, 300 * 180);
  const x = (v: number) => (1+v)*width/2;
  const y = (v: number) => (1-v)*height/2;
  const people = projectScene(scene).filter(p => p.inFrame);
  const set = projectProps(scene).filter(p => p.category === 'prop' && p.inFrame);
  return <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true"
    style={{aspectRatio: width/height}} className="mx-auto block max-h-44 w-full rounded bg-zinc-900">
    {[1,2].map(t => <line key={t} x1={width*t/3} x2={width*t/3} y1="0" y2={height} stroke="#52525b"/>)}
    {set.sort((a,b)=>b.distanceM-a.distanceM).map(p=>
      <polygon key={p.id} points={p.poly.map(([u,v])=>x(u)+','+y(v)).join(' ')} stroke="#94a3b8" fill="#64748b" fillOpacity=".5"/>)}
    {people.sort((a,b)=>b.distanceM-a.distanceM).map(p=>{
      const h=y(p.screenBottom)-y(p.screenTop);
      if (h<=0) return null;
      return <g key={p.id} data-lens-actor={p.id} fill={p.id===target?'#f5b43c':'#cbd5e1'}
        transform={`translate(${x(p.screenX)} ${y(p.screenTop)})`}>
        <circle cy={h*.09} r={h*.09}/>
        <rect x={-h*.13} y={h*.2} width={h*.26} height={h*.8} rx={h*.05}/>
      </g>;
    })}
  </svg>;
}

export function StageLensBoard({scene, change}:{scene:StageScene;change:(camera:StageCamera)=>void}) {
  const [open,setOpen]=useState(false);
  const [pin,setPin]=useState(false);
  const [id,setId]=useState('');
  const [original,setOriginal]=useState<StageCamera>();
  const actor=scene.actors.find(a=>a.id===id) ?? (pin ? undefined : scene.actors[0]);
  if (!actor && !original && !pin) return null;
  return <details className="col-span-2 min-w-0 rounded border border-[var(--cinema-border)] p-2 text-xs"
    onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer">焦段对照板</summary>
    {open && <>
      <div className="my-2 flex flex-wrap items-center gap-2">
        <select aria-label="对照主体" className="max-w-full rounded bg-[var(--cinema-bg)]" value={actor?.id || ''} onChange={e=>setId(e.target.value)}>
          {!actor && <option value="">原主体已移除，请重新选择</option>}
          {scene.actors.map((a,i)=><option key={a.id} value={a.id}>{i+1}. {a.name||a.id}</option>)}
        </select>
        <label className="flex items-center gap-1"><input type="checkbox" checked={pin} onChange={e=>{
          if (e.target.checked && actor) setId(actor.id);
          setPin(e.target.checked);
        }}/>锁定主体大小</label>
        {original && <button type="button" className="rounded border px-2 py-1" onClick={()=>{change(original);setOriginal(undefined);}}>恢复对照前机位</button>}
      </div>
      <p className="mb-2 opacity-80">{pin?'移动相机保持主体大小和位置，观察背景变化。':'保持机位，仅改变焦距。'}橙色为主体，灰色为其他人物和道具轮廓。</p>
      {actor && <div className="grid grid-cols-2 gap-2">
        {(['24','35','50','85'] as const).map(lens=>{
          const camera=compareLens(scene,lens,pin?actor.id:undefined);
          const view=camera && {...scene,camera};
          const subject=view && projectScene(view).find(p=>p.id===actor.id);
          return <div key={lens} className="min-w-0 rounded border border-[var(--cinema-border)] p-1">
            <b>{lens} mm</b>
            {view && camera && subject ? <>
              <Diagram scene={view} target={actor.id}/>
              <p className="my-1">{subject.inFrame ? Math.round(50*(subject.screenTop-subject.screenBottom))+'% 画高' : '主体出画'} · {subject.distanceM.toFixed(1)} m</p>
              <button type="button" className="rounded border px-2 py-1" onClick={()=>{
                setOriginal(original ?? scene.camera);
                change(camera);
              }}>采用 {lens} mm</button>
            </> : <p>主体出画或机位超界，请移动机位或取消锁定。</p>}
          </div>;
        })}
      </div>}
    </>}
  </details>;
}
