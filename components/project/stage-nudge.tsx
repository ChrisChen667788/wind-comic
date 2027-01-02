'use client';
import { useState } from 'react';
import type { useStagePositions } from './stage-position-locks';
type Positions = ReturnType<typeof useStagePositions>;
export type PlacementTarget = { kind: 'actor' | 'prop'; id: string } | { kind: 'camera' };
export type PlacementKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';
const delta = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] } as const;
const label = { ArrowUp: '向上', ArrowDown: '向下', ArrowLeft: '向左', ArrowRight: '向右' };
const arrows = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
type XY = { x: number; z: number };
const grid = (v: number) => Math.round(v * 10) / 10;
export function stagePoint(x: number, z: number, snap = false) {
  const bound = (v: number, min: number, max: number) =>
    Number(Math.max(min, Math.min(max, snap ? grid(v) : v)).toFixed(2));
  return { x: bound(x, -6, 6), z: bound(z, -2, 12) };
}
export function stepPosition(point: XY, key: PlacementKey, big: boolean, snap: boolean) {
  const [dx, dz] = delta[key];
  const distance = big ? 0.5 : 0.1;
  const { x, z } = stagePoint(point.x + dx * distance, point.z + dz * distance, snap);
  // Nudging one axis should never silently straighten the other.
  return { x: dx ? x : point.x, z: dz ? z : point.z };
}
const code = (t: PlacementTarget) => (t.kind === 'camera' ? 'camera' : t.kind + '/' + t.id);
export function useStageNudge(state: Positions) {
  const [choice, choose] = useState('');
  const [snap, setSnap] = useState(false);
  const [big, setBig] = useState(false);
  const { scene, setScene } = state;
  const candidates = [
    ...scene.actors.map((a, i) => ({
      target: { kind: 'actor' as const, id: a.id },
      text: '角色 ' + (i + 1) + ' · ' + (a.name || '未命名'),
      point: a,
      locked: state.actorLocked(a.id),
    })),
    ...(scene.props ?? []).map((p, i) => ({
      target: { kind: 'prop' as const, id: p.id },
      text: '道具 ' + (i + 1) + ' · ' + p.name,
      point: p,
      locked: state.propLocked(p),
    })),
    { target: { kind: 'camera' as const }, text: '机位', point: scene.camera, locked: false },
  ];
  const selected = candidates.find((v) => code(v.target) === choice) ?? candidates[0];
  function move(target: PlacementTarget, key: string, shift = false) {
    if (!Object.hasOwn(delta, key)) return false;
    choose(code(target));
    const current = candidates.find((v) => code(v.target) === code(target));
    if (current && !current.locked) {
      const step = (p: XY) => stepPosition(p, key as PlacementKey, big || shift, snap);
      setScene((s) => {
        if (target.kind === 'camera') return { ...s, camera: { ...s.camera, ...step(s.camera) } };
        if (target.kind === 'actor')
          return { ...s, actors: s.actors.map((a) => (a.id === target.id ? { ...a, ...step(a) } : a)) };
        return { ...s, props: s.props?.map((p) => (p.id === target.id ? { ...p, ...step(p) } : p)) };
      });
    }
    return true;
  }
  return {
    selected,
    candidates,
    move,
    choose,
    select: (t: PlacementTarget) => choose(code(t)),
    snap,
    setSnap,
    big,
    setBig,
    state,
  };
}
const button =
  'min-h-11 rounded-lg border border-white/20 bg-white/5 px-2 text-base focus-visible:outline disabled:opacity-40';
export function StageNudge({ controls: c }: { controls: ReturnType<typeof useStageNudge> }) {
  const { target, point, locked } = c.selected;
  return (
    <details
      className="mt-2 min-w-0 rounded-xl border border-white/15 bg-zinc-950/60 px-3 text-xs text-white"
      data-stage-nudge=""
    >
      <summary className="cursor-pointer py-3 text-sm">触控微调 · {c.big ? '50' : '10'} 厘米</summary>
      <label>
        摆位对象
        <select
          className="my-2 block min-h-11 w-full min-w-0 rounded-lg bg-zinc-900 px-2 text-sm"
          value={code(target)}
          onChange={(e) => c.choose(e.target.value)}
        >
          {c.candidates.map((v) => (
            <option key={code(v.target)} value={code(v.target)}>
              {v.text}
              {v.locked ? ' · 已锁定' : ''}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={c.big} onChange={(e) => c.setBig(e.target.checked)} />
          大步 50 厘米
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={c.snap} onChange={(e) => c.setSnap(e.target.checked)} />
          吸附到 10 厘米网格
        </label>
      </div>
      <p role="status" className="py-2 text-amber-200 tabular-nums">
        X {point.x.toFixed(2)} 米 · Z {point.z.toFixed(2)} 米 {locked ? '· 坐标已锁定' : ''}
      </p>
      <div className="mb-3 grid grid-cols-4 gap-2">
        {(['ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight'] as const).map((key) => (
          <button
            type="button"
            key={key}
            className={button}
            aria-label={label[key] + '微调'}
            disabled={locked}
            onClick={() => c.move(target, key)}
          >
            {arrows[key]}
          </button>
        ))}
        <button
          type="button"
          className={button + ' col-span-4 !text-sm'}
          disabled={!c.state.canUndo}
          onClick={c.state.undo}
        >
          撤销上次移动
        </button>
      </div>
    </details>
  );
}
