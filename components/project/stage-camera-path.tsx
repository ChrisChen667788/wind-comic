'use client';

import { useState } from 'react';
import { StageMotionExport } from './stage-motion-export';
import { StagePathReview } from './stage-path-review';
import type { StageCamera, StageScene } from '@/lib/stage-blocking';
import { cameraAt, keyCamera, motionMarks, parseCameraPath, type CameraPath, type MotionMark } from '@/lib/stage-motion';

const labels = {start:'起点',hold:'停顿',end:'终点'};
const button = 'rounded border px-2 py-1 disabled:opacity-50';

export function StageCameraPath({shotNumber, scene, camera, path, edit, preview}:{
  shotNumber: number;
  scene: StageScene;
  camera: StageCamera;
  path?: CameraPath;
  edit:(path?:CameraPath)=>void;
  preview:(camera:StageCamera)=>void;
}) {
  const [ms,setMs]=useState(0);
  const [error,setError]=useState('');
  const [backup,setBackup]=useState<StageCamera>();
  const [removed,setRemoved]=useState<CameraPath>();
  const seek=(value:number)=>{
    if (!path) return;
    setBackup(backup ?? camera);
    setMs(value);
    preview(cameraAt(path,value));
  };
  const record=(mark:MotionMark)=>{
    const now=keyCamera(camera);
    const input=path ?? { start:now, hold:now, end:now, durationMs:5000, pauseMs:1000, easing:'smooth' };
    const next=parseCameraPath({...input,[mark]:now});
    if(!next){ setError('当前机位超出舞台范围，请移回舞台再记录。'); return; }
    setError('');setRemoved(undefined);edit(next);
    setMs(mark==='start'?0:mark==='hold'?next.durationMs/2:next.durationMs);
  };
  return (
    <details className="col-span-2 min-w-0 rounded border border-[var(--cinema-border)] p-2 text-xs">
      <summary className="cursor-pointer">运镜关键帧{path ? ' · '+path.durationMs/1000+' 秒' : ''}</summary>
      <p className="my-2 opacity-80">先设起点，再调机位并记录停顿和终点。保存站位时同时保存路径和当前静态机位。预览不会下单，视频生成仍使用静态机位。</p>
      {!path ? <div className="flex flex-wrap gap-1">
        <button className={button} type="button" onClick={()=>record('start')}>以当前机位建立路径</button>
        {removed && <button className={button} type="button" onClick={()=>{edit(removed);setRemoved(undefined);}}>撤回移除</button>}
      </div> : <>
        {motionMarks.map(mark=>{
          const c=path[mark];
          return <div key={mark} className="mb-1 flex flex-wrap items-center gap-1">
            <button className={button} type="button" onClick={()=>record(mark)}>记录{labels[mark]}</button>
            <button className={button} type="button" onClick={()=>seek(mark==='start'?0:mark==='hold'?path.durationMs/2:path.durationMs)}>查看{labels[mark]}</button>
            <span>{c.x.toFixed(2)}, {c.z.toFixed(2)} m · {c.yawDeg.toFixed(1)}° · {c.lens==='anamorphic'?'变形宽银幕':(c.lens??'35')+' mm'}</span>
          </div>;
        })}
        <label className="flex items-center gap-2">总时长
          <input type="range" min={500} max={120000} step={100} value={path.durationMs} className="min-w-0 flex-1"
            onChange={e=>{const durationMs=Number(e.target.value); edit({...path,durationMs,pauseMs:Math.min(path.pauseMs,durationMs-200)});setMs(Math.min(ms,durationMs));}}/>
          {(path.durationMs/1000).toFixed(1)} 秒
        </label>
        <label className="flex items-center gap-2">停顿时长
          <input type="range" min={0} max={path.durationMs-200} step={100} value={path.pauseMs} className="min-w-0 flex-1"
            onChange={e=>edit({...path,pauseMs:Number(e.target.value)})}/>
          {(path.pauseMs/1000).toFixed(1)} 秒
        </label>
        <label>缓动 <select className="rounded bg-[var(--cinema-bg)]" value={path.easing}
          onChange={e=>edit({...path,easing:e.target.value==='linear'?'linear':'smooth'})}>
          <option value="smooth">缓入缓出</option><option value="linear">匀速</option>
        </select></label>
        <label className="my-2 flex items-center gap-2">预览时间
          <input type="range" aria-label="运镜预览时间" min={0} max={path.durationMs} step={1} value={ms} className="min-w-0 flex-1"
            onChange={e=>seek(Number(e.target.value))}/>
          {(ms/1000).toFixed(3)} 秒
        </label>
        <p className="mb-2 opacity-80">两段移动均分扣除停顿后的时间。焦段在到达关键帧时切换。调节时长或缓动后，拖动时间条查看新位置。</p>
        <StageMotionExport shotNumber={shotNumber} path={path} aspect={scene.aspect} />
        <StagePathReview scene={scene} path={path} seek={seek} />
        <button className={button} type="button" onClick={()=>{setRemoved(path);edit(undefined);setError('');}}>移除路径</button>
      </>}
      {backup && <button type="button" className={button} onClick={()=>{preview(backup);setBackup(undefined);}}>恢复预览前机位</button>}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
