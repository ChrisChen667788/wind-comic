'use client';

import { useState } from 'react';
import type { StageScene } from '@/lib/stage-blocking';
import type { CameraPath } from '@/lib/stage-motion';
import { reviewCameraPath, type MotionWarning } from '@/lib/stage-path-review';

const kind = { speed:'速度', collision:'穿模', occlusion:'遮挡' };
const time = (ms:number) => (ms/1000).toFixed(3)+' 秒';

export function StagePathReview({scene,path,seek}:{scene:StageScene;path:CameraPath;seek:(ms:number)=>void}){
  const [report,setReport]=useState<{key:string;rows:MotionWarning[]}>();
  const [limit,setLimit]=useState(8);
  const key=JSON.stringify([path,scene.actors,scene.props,scene.aspect]);
  return <section aria-label="运镜风险" className="my-2 space-y-1 border-t border-[var(--cinema-border)] pt-2">
    <button type="button" className="rounded border px-2 py-1" onClick={()=>{
      setLimit(8);setReport({key,rows:reviewCameraPath(scene,path)});
    }}>{report?'重新检查运镜':'检查运镜路径'}</button>
    <p className="opacity-75">每 0.1 秒检查遮挡，按包围盒估计穿模。移动超过 6 m/s 或转动超过 120°/s 时提醒。请复核门窗和镂空处。</p>
    {report && (key!==report.key ? <p role="status">站位或路径已变，请重新检查。</p> : <>
      <p role="status">{report.rows.length?'发现 '+report.rows.length+' 段风险，点时间定位。':'采样未发现明显风险。'}</p>
      {report.rows.slice(0,limit).map((row,i)=>
        <button type="button" key={i} className="block w-full break-words rounded bg-white/5 p-1 text-left"
          onClick={()=>seek(row.ms)}>
          <span className="text-[var(--cinema-amber)]">{time(row.ms)}{row.until>row.ms?' 至 '+time(row.until):''}</span>
          {' · '+kind[row.type]+' · '+row.message}
        </button>)}
      {report.rows.length>limit && <button type="button" className="underline" onClick={()=>setLimit(n=>n+8)}>继续查看</button>}
    </>)}
  </section>;
}
