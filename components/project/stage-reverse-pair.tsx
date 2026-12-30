'use client';

import { useState } from 'react';
import type { StageCamera, StageScene } from '@/lib/stage-blocking';
import { axisDistance, reversePair } from '@/lib/stage-reverse';

type Pair = {
  original: StageCamera;
  other: StageCamera;
  active: 0 | 1;
  side: number;
  marks: string;
  aspect?: string;
};

export function StageReversePair({ scene, change }: { scene: StageScene; change: (c: StageCamera) => void }) {
  const { actors, camera } = scene;
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [error, setError] = useState('');
  const [pair, setPair] = useState<Pair>();
  const a = actors.find(x => x.id === first) ?? (pair ? undefined : actors[0]);
  const b = actors.find(x => x.id === second) ?? (pair ? undefined : actors.find(x => x.id !== a?.id));
  if (!b && !pair) return null;
  const marks = JSON.stringify([a, b].map(x => x && [x.id, x.x, x.z, x.heightM, x.posePreset]));
  const stale = pair && (pair.marks !== marks || pair.aspect !== scene.aspect);
  const side = a && b ? axisDistance(a, b, camera) : null;

  function create() {
    if (!a || !b) return;
    const result = reversePair(scene, a.id, b.id);
    if (!result.cameras) { setError(result.error); return; }
    setError('');
    setFirst(a.id);
    setSecond(b.id);
    setPair({ original: camera, aspect: scene.aspect, other: result.cameras[1], active: 0, side: result.side, marks });
    change(result.cameras[0]);
  }
  const button = 'rounded border px-2 py-1 disabled:opacity-50';
  return (
    <details className="col-span-2 min-w-0 rounded border border-[var(--cinema-border)] p-2 text-xs">
      <summary className="cursor-pointer">双人正反打{pair && (pair.active ? ' · 反打' : ' · 正打')}</summary>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {([a,b] as const).map((actor, i) =>
          <select key={i} className="max-w-full rounded bg-[var(--cinema-bg)]" disabled={!!pair}
            aria-label={i ? '反打主角' : '正打主角'} value={actor?.id ?? ''}
            onChange={e => { setError(''); (i ? setSecond : setFirst)(e.target.value); }}>
            {!actor && <option value="">原角色已移除</option>}
            {actors.map((x, j) => <option key={x.id} value={x.id}>{j+1}. {x.name || x.id}</option>)}
          </select>)}
        {pair ? <>
          <button type="button" className={button} disabled={stale} onClick={() => {
            setPair({ ...pair, active: pair.active ? 0 : 1, other: camera });
            change(pair.other);
          }}>{pair.active ? '切回正打' : '切到反打'}</button>
          <button type="button" className={button} onClick={() => { change(pair.original); setPair(undefined); }}>还原原机位</button>
          <button type="button" className={button} onClick={() => setPair(undefined)}>保留当前机位</button>
        </> : <button type="button" className={button} onClick={create}>预览机位对</button>}
      </div>
      <p className="mt-1 opacity-80">用上方机位控件分别微调。切换保留两组调整，保存只写当前机位。关闭后另一组不保留。</p>
      {(error || stale || (pair && side !== null && side * pair.side <= 0)) &&
        <p role="alert" className="mt-1 text-amber-300">{error || (stale
          ? '角色、站位或画幅有变化，请还原或保留当前机位，再重新预览。' : '机位已到达或越过视线轴，请核对画面左右。')}</p>}
    </details>
  );
}
