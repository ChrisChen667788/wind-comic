import { DEFAULT_RIG, type LightRig } from '@/lib/stage-light-rig';
import type { StageScene } from '@/lib/stage-blocking';

type Lighting = Pick<StageScene, 'lighting' | 'lightRig'>;
const channels = [['key', '主光'], ['fill', '辅光'], ['ambient', '环境光']] as const;

export function StageLightPanel({ scene, saved, change }: {
  scene: Lighting;
  saved: Lighting;
  change(value: Lighting): void;
}) {
  const rig: LightRig = scene.lightRig ?? DEFAULT_RIG;
  return <details className="rounded border border-white/10 p-2 text-xs">
    <summary className="cursor-pointer">本镜布光 · {scene.lightRig ? '自定义' : '默认'} · {channels.map(([key, label]) => label + ' ' + rig[key]).join(' / ')}</summary>
    <div className="mt-2 grid gap-3 sm:grid-cols-3">
      {channels.map(([key, label]) => <label key={key} className="flex min-w-0 items-center gap-2">
        {label}
        <input aria-label={label + '强度'} type="range" min="0" max="3" step="0.01"
          className="min-w-0 flex-1" value={rig[key]}
          onChange={e => change({lightRig: {...rig, [key]: e.currentTarget.valueAsNumber}})} />
        <span className="w-8 tabular-nums">{rig[key].toFixed(2)}</span>
      </label>)}
    </div>
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button type="button" className="rounded border px-2 py-1"
        onClick={() => change({lighting: saved.lighting, lightRig: saved.lightRig})}>还原已存布光</button>
      <button type="button" className="rounded border px-2 py-1"
        onClick={() => change({lightRig: undefined})}>恢复默认强度</button>
      <span className="opacity-70">仅对本镜生效。保存站位后更新布光，二维草图不模拟明暗。</span>
    </div>
  </details>;
}
