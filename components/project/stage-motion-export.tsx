import { useMemo } from 'react';
import { motionHandoff } from '@/lib/stage-motion-handoff';
import type { CameraPath } from '@/lib/stage-motion';

export function StageMotionExport({ shotNumber, path, aspect }: { shotNumber:number; path:CameraPath; aspect?: string }) {
  const data = useMemo(() => motionHandoff(shotNumber, path, aspect), [shotNumber, path, aspect]);
  if (!data) return <p role="alert">请核对镜号和运镜参数后再导出。</p>;
  const filename = 'shot-' + shotNumber + '-camera.json';
  const href = 'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(data,null,2));
  return <details className="my-2 rounded border border-white/10 px-2 py-1 text-xs">
    <summary className="cursor-pointer">交接运镜 · 第 {shotNumber} 镜</summary>
    <div className="mt-2 space-y-2 break-words">
      <p>{data.delivery.note}</p>
      <p>需核对的参数包括{data.delivery.unmapped.join('、')}。</p>
      <p>起点视角 · 水平 {data.marks[0].horizontalFovDeg.toFixed(1)}° · 垂直 {data.marks[0].verticalFovDeg.toFixed(1)}°</p>
      <p>{data.delivery.brief}</p>
      <a className="inline-block rounded border px-2 py-1" href={href} download={filename}>下载运镜 JSON</a>
      <p className="opacity-70">导出当前编辑值，包含镜号和机位参数。下载不会保存站位。</p>
    </div>
  </details>;
}
