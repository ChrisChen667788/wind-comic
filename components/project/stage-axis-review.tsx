'use client';

import { useState } from 'react';
import type { StageScene } from '@/lib/stage-blocking';
import { compareAxis, sharedCast } from '@/lib/stage-axis';
import { validStageSnapshot } from '@/lib/stage-camera-draft';

type ReviewProps = {
  projectId: string;
  shotNumber: number;
  scene: StageScene;
  change: (value: boolean) => void;
};

export function StageAxisReview(props: ReviewProps) {
  // The other shot's cast, camera and pending fetch belong to one project and shot only.
  if (props.shotNumber < 2) return null;
  return <AxisForShot key={JSON.stringify([props.projectId, props.shotNumber])} {...props} />;
}

function AxisForShot({ projectId, shotNumber, scene, change }: ReviewProps) {
  const [previous, setPrevious] = useState<StageScene>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState('');
  const [right, setRight] = useState('');

  async function load() {
    setBusy(true);
    setPrevious(undefined);
    setMessage('');
    try {
      const shot = shotNumber - 1;
      const response = await fetch('/api/projects/' + encodeURIComponent(projectId) + '/stage?shot=' + shot, {cache:'no-store'});
      const snapshot = response.ok && validStageSnapshot(await response.json(), shot);
      if (!snapshot) throw Error();
      if (!snapshot.scene) setMessage('上一镜尚未保存站位。');
      else setPrevious(snapshot.scene);
    } catch {
      setMessage('无法读取上一镜，可以重新检查。');
    } finally { setBusy(false); }
  }

  const cast = previous ? sharedCast(previous, scene) : [];
  const first = cast.find(c => c.name === left)?.name ?? cast[0]?.name;
  const second = cast.find(c => c.name === right)?.name ?? cast.find(c => c.name !== first)?.name;
  const review = previous && first && second ? compareAxis(previous, scene, first, second) : null;
  const marked = !!scene.intentionalCrossing;
  const distance = (n: number) => (Math.abs(n) < 0.05 ? '轴上' : n < 0 ? '负侧' : '正侧') + ' ' + Math.abs(n).toFixed(2) + ' m';
  return (
    <section aria-label="视线轴检查" className="my-2 space-y-1 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={load} className="rounded border px-2 py-1">
          {busy ? '读取中…' : previous ? '重新核对视线轴' : '核对上镜视线轴'}
        </button>
        {(previous || marked) && <label className="flex items-center gap-1">
          <input type="checkbox" checked={marked} onChange={e => change(e.target.checked)} />
          本镜有意越轴
        </label>}
      </div>
      {message && <p role="status">{message}</p>}
      {previous && (cast.length < 2 ? <p>两镜需要至少两位同名且名字唯一的演员。</p> : <>
        <div className="flex flex-wrap items-center gap-1">
          {([first, second] as const).map((name,i) => <select key={i} aria-label={i ? '视线轴终点' : '视线轴起点'}
            className="max-w-full rounded bg-[var(--cinema-bg)]" value={name}
            onChange={e => (i ? setRight : setLeft)(e.target.value)}>
            {cast.map(c => <option key={c.name}>{c.name}</option>)}
          </select>)}
          <span className="opacity-80">沿起点到终点比较机位</span>
        </div>
        {review ? <>
          <div className="flex flex-wrap items-center gap-2">
            {([true, false] as const).map(old => {
              const a = old ? review.a.before : review.a.actor;
              const b = old ? review.b.before : review.b.actor;
              const cam = old ? previous.camera : scene.camera;
              const x = (v: number) => Math.max(0, Math.min(12, v+6));
              const z = (v: number) => Math.max(0, Math.min(14, 12-v));
              return <div key={String(old)} className="flex items-center gap-1">
                <svg aria-hidden="true" viewBox="-1 -1 14 16" className="h-14 w-12 rounded bg-white/5">
                  <line x1={x(a.x)} x2={x(b.x)} y1={z(a.z)} y2={z(b.z)} stroke="currentColor" strokeWidth=".32"/>
                  <circle cx={x(a.x)} cy={z(a.z)} r=".6" fill="currentColor"/>
                  <circle cx={x(b.x)} cy={z(b.z)} r=".6" fill="currentColor"/>
                  <circle cx={x(cam.x)} cy={z(cam.z)} r=".75" fill="var(--cinema-amber,#f5b43c)"/>
                </svg>
                {old ? '上镜 ' : '本镜 '}{distance(old ? review.then : review.now)}
              </div>;
            })}
          </div>
          <p className="opacity-75">黄点为机位。两镜应共用同一场景坐标。</p>
          {/* Keep changing metre readings out of the live region. */}
          <p role="status" className={review.crossed && !marked ? 'text-amber-300' : ''}>
            {review.onLine ? '机位靠近视线轴，暂不判断。'
              : review.crossed ? (marked ? '已注明本镜有意越轴。' : '与上一镜相比，机位已越轴。请核对左右关系，仍可保存。')
                : '两镜机位在视线轴同侧。'}
          </p>
        </> : <p>请选择两位不同的演员，并确保两镜中的站位都至少相距 20 厘米。</p>}
      </>)}
    </section>
  );
}
