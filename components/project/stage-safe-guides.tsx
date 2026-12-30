'use client';

import { useState } from 'react';
import { sensorDims } from '@/lib/stage-lens';
import { SafeAreaOverlay } from '@/components/ui/safe-area-overlay';

export function cropWindow(source: string | undefined, target: string) {
  const src = sensorDims(source);
  const dest = target ? sensorDims(target) : src;
  const ratio = dest.sW / dest.sH;
  const k = ratio / (src.sW / src.sH);
  return { width: Math.min(1,k), height: Math.min(1,1/k), vertical: Math.abs(ratio - 9/16)<1e-5 };
}

/** Editor-only DOM. Never passed through the 3D scene, canvas, sketch or render payload. */
export function useStageGuides(aspect: string | undefined, initial: boolean, orbit: boolean) {
  const [caption, setCaption] = useState(false);
  const [platform, setPlatform] = useState(initial);
  const [target, setTarget] = useState('');
  const crop = cropWindow(aspect,target);
  const showUI = platform && crop.vertical;
  const overlay = (caption || showUI || target) && (
    <div aria-hidden="true" data-stage-guides className="pointer-events-none absolute inset-0 overflow-hidden rounded-md">
      <div data-guide-crop className="absolute"
        style={{
          left: (1-crop.width)*50+'%', top: (1-crop.height)*50+'%',
          width: crop.width*100+'%', height: crop.height*100+'%',
          boxShadow: target ? '0 0 0 700px rgba(0,0,0,.57), inset 0 0 0 1px #f9fafb' : undefined,
        }}>
        {showUI && <SafeAreaOverlay compact />}
        {caption && <div data-guide-caption className="absolute h-[13%] rounded-sm border border-cyan-400 bg-cyan-400/20"
          style={{left:'8%', right:showUI?'18%':'8%',bottom:showUI?'23%':'9%'}}/>}
      </div>
    </div>
  );
  const controls = (
    <details className="mb-2 rounded border border-[var(--cinema-border)] p-2 text-xs">
      <summary className="cursor-pointer">安全构图区{overlay && !orbit ? ' · 已显示' : ''}</summary>
      {orbit ? <p className="mt-1 opacity-80">切回机位视角或平面预览查看辅助线。</p> : <>
        <div className="my-2 flex flex-wrap items-center gap-2">
          <select aria-label="模拟居中裁切" className="rounded bg-[var(--cinema-bg)]" value={target} onChange={e=>setTarget(e.target.value)}>
            <option value="">原画幅</option>
            {['9:16','1:1','16:9'].map(r=><option key={r} value={r}>居中裁切 {r}</option>)}
          </select>
          <label className="flex items-center gap-1"><input type="checkbox" checked={caption} onChange={e=>setCaption(e.target.checked)}/>字幕带</label>
          <label className="flex items-center gap-1"><input type="checkbox" disabled={!crop.vertical} checked={showUI} onChange={e=>setPlatform(e.target.checked)}/>平台按钮区</label>
          <button type="button" className="rounded border px-2 py-1" onClick={()=>{setCaption(false);setPlatform(false);setTarget('');}}>关闭全部辅助线</button>
        </div>
        <p className="opacity-80">灰色为裁掉的画面，青色为字幕建议位置。黄色模拟 9:16 平台遮挡，实际界面可能不同。只在预览中显示。</p>
      </>}
    </details>
  );
  return { controls, overlay: orbit ? null : overlay };
}
