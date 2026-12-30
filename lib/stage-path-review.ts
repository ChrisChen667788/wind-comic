import { auditStaging, CAMERA_ACTOR_CLEARANCE_M, type StageCamera, type StageProp, type StageScene } from './stage-blocking';
import { cameraAt, type CameraPath } from './stage-motion';
import { modelYawDeg, propSizeM } from './stage-props';

export type MotionWarning = {
  ms: number;
  until: number;
  type: 'collision' | 'speed' | 'occlusion';
  message: string;
};

// Intersect a swept camera segment with an oriented box, including thin walls
// between samples. Rooms may contain the camera; only crossing a boundary counts.
function intersects(a: StageCamera, b: StageCamera, p: StageProp) {
  const {w,h,d}=propSizeM(p);
  const r=modelYawDeg(p.yawDeg,p)*Math.PI/180;
  const sin=Math.sin(r), cos=Math.cos(r);
  const local=(c:StageCamera)=>[
    (c.x-p.x)*cos-(c.z-p.z)*sin,
    (c.x-p.x)*sin+(c.z-p.z)*cos,
    (c.heightM??1.6)-(p.yM??0)-h/2,
  ];
  const from=local(a),to=local(b),radius=[w/2,d/2,h/2];
  let low=0,high=1;
  for(let i=0;i<3;i++){
    const v=to[i]-from[i],extent=radius[i];
    if(Math.abs(v)<1e-9){
      if(Math.abs(from[i])>extent)return null;
      continue;
    }
    const t0=(-extent-from[i])/v, t1=(extent-from[i])/v;
    low=Math.max(low,Math.min(t0,t1));
    high=Math.min(high,Math.max(t0,t1));
    if(low>high)return null;
  }
  if(p.category==='scene') {
    if (low>0) return low;
    return high<1 ? high : null;
  }
  return (low+high)/2;
}

// Map distance back to time on a smooth path before seeking a thin obstacle.
function timeAt(path:CameraPath,start:number,end:number,t:number,a:StageCamera,b:StageCamera) {
  if (path.easing==='linear' || end<=start || t===0 || t===1) return start+(end-start)*t;
  const delta=(c:StageCamera)=>Math.hypot(c.x-a.x,c.z-a.z,(c.heightM??1.6)-(a.heightM??1.6));
  const distance=delta(b)*t;
  if (!distance) return start;
  let lo=start,hi=end;
  for(let step=0;step<12;step++){
    const mid=(lo+hi)/2;
    if(delta(cameraAt(path,mid))<distance)lo=mid;
    else hi=mid;
  }
  return (lo+hi)/2;
}

export function reviewCameraPath(scene:StageScene,path:CameraPath):MotionWarning[]{
  const warnings:MotionWarning[]=[];
  const times = new Set([0,path.durationMs,(path.durationMs-path.pauseMs)/2,(path.durationMs+path.pauseMs)/2]);
  for(let ms=100;ms<path.durationMs;ms+=100)times.add(ms);
  let active=new Map<string,MotionWarning>();
  let prevMs=0, prev=path.start;
  for(const ms of [...times].sort((a,b)=>a-b)){
    const at=cameraAt(path,ms);
    const next=new Map<string,MotionWarning>();
    function note(type:MotionWarning['type'],key:string,message:string,when=ms){
      const id=type+'/'+key;
      const existing=active.get(id)??next.get(id);
      const item=existing??{type,ms:Math.round(when),until:ms,message};
      if(!existing)warnings.push(item);
      item.until=ms;
      next.set(id,item);
    }
    const dt=(ms-prevMs)/1000;
    if(dt>0){
      const speed=Math.hypot(at.x-prev.x,at.z-prev.z,(at.heightM??1.6)-(prev.heightM??1.6))/dt;
      const yaw=Math.abs(((at.yawDeg-prev.yawDeg+540)%360)-180)/dt;
      const pitch=Math.abs((at.pitchDeg??0)-(prev.pitchDeg??0))/dt;
      if(speed>6)note('speed','travel','移动过快 · '+speed.toFixed(1)+' m/s');
      if(Math.max(yaw,pitch)>120)note('speed','turn','转动过快 · '+Math.max(yaw,pitch).toFixed(0)+'°/s');
    }
    // Each leg is straight in world space even when its speed is eased.
    const dx = at.x - prev.x, dz = at.z - prev.z;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared > 0) {
      for (const actor of scene.actors) {
        const x = actor.x - prev.x, z = actor.z - prev.z;
        const t = (x * dx + z * dz) / lengthSquared;
        if (t <= 0 || t >= 1 || Math.hypot(x - t * dx, z - t * dz) >= CAMERA_ACTOR_CLEARANCE_M) continue;
        note('collision', 'actor/' + actor.id, '机位经过 ' + (actor.name || actor.id) + ' 的站位，请核对间距',
          timeAt(path, prevMs, ms, t, prev, at));
      }
    }
    for(const prop of scene.props??[]){
      if(prop.category!=='scene'&&!prop.solid)continue;
      const hit=intersects(prev,at,prop);
      if(hit!==null)note('collision',prop.id,prop.name+(prop.category==='scene'?' · 穿过场景边界':' · 穿过实心道具'),timeAt(path,prevMs,ms,hit,prev,at));
    }
    for(const issue of auditStaging({...scene,camera:at})){
      if(issue.kind==='prop-hides-face'||issue.kind==='occluded')note('occlusion',issue.message,issue.message);
      if(issue.kind==='camera-inside-actor')note('collision','actor/'+issue.actorId,issue.message);
    }
    active=next;prevMs=ms;prev=at;
  }
  return warnings.sort((a,b)=>a.ms-b.ms);
}
