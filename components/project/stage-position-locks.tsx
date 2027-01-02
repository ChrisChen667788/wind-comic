'use client';

import { useRef, useState, type SetStateAction } from 'react';
import type { StageScene, StageProp } from '@/lib/stage-blocking';

type Layer = 'ground' | 'cast' | 'objects';
const layers: Record<Layer, string> = { ground: '地面与场景', cast: '角色站位', objects: '道具摆位' };
type Scope = 'project' | 'shot';
type History = { scene: StageScene; before?: StageScene; gesture?: number };

function read(key?: string): string[] {
  if (!key) return [];
  try {
    const data = sessionStorage.getItem(key);
    if (data && data.length <= 8192) {
      const items: unknown = JSON.parse(data);
      if (Array.isArray(items) && items.length <= 32 && items.every(x => typeof x === 'string')) return items;
    }
  } catch { /* No persisted settings. The in-memory guard still works. */ }
  return [];
}

function geometry(p: StageProp) {
  return [p.x, p.z, p.yM ?? 0, p.yawDeg, p.scale ?? 1, p.category, p.modelId];
}

export function useStagePositions(initial: () => StageScene, projectKey?: string, shotKey?: string) {
  const [history, update] = useState<History>(() => ({ scene: initial() }));
  const sequence = useRef(0);
  const gesture = useRef<number | undefined>(undefined);
  const keys = {
    project: projectKey && 'wind.stage.lock.project.' + projectKey,
    shot: shotKey && 'wind.stage.lock.shot.' + shotKey,
  };
  const [locks, setLocks] = useState(() => ({ project: read(keys.project), shot: read(keys.shot) }));
  const [localOnly, setLocalOnly] = useState(false);
  const globalLock = (layer: Layer) => locks.project.includes(layer);
  const locked = (layer: Layer, id: string) => globalLock(layer) || locks.shot.includes(layer + '/' + id);
  const actorLocked = (id: string) => locked('cast', id);
  const propLocked = (p: StageProp) => locked(p.category === 'scene' ? 'ground' : 'objects', p.id);

  function toggle(scope: Scope, id: string) {
    const list = locks[scope];
    const next = list.includes(id) ? list.filter(k => k !== id) : [...list, id];
    setLocks({ ...locks, [scope]: next });
    // Undo cannot restore a layout behind a newly engaged lock.
    update(h => ({ scene: h.scene }));
    const key = keys[scope];
    if (!key) { setLocalOnly(true); return; }
    try {
      if (next.length) sessionStorage.setItem(key, JSON.stringify(next));
      else sessionStorage.removeItem(key);
    } catch { setLocalOnly(true); }
  }

  function setScene(edit: SetStateAction<StageScene>) {
    const currentGesture = gesture.current;
    update(h => {
      const old = h.scene;
      const next = typeof edit === 'function' ? edit(old) : edit;
      if (next === old) return h;
      // Keep the preview, save and sketch paths on exactly the same scene.
      const cameraMoved = old.camera.x !== next.camera.x || old.camera.z !== next.camera.z;
      if (!cameraMoved && old.actors === next.actors && old.props === next.props) return { ...h, scene: next };
      let moved = cameraMoved || old.actors.length !== next.actors.length || (old.props?.length ?? 0) !== (next.props?.length ?? 0);
      for (const a of old.actors) {
        const b = next.actors.find(x => x.id === a.id);
        if (!b || a.x !== b.x || a.z !== b.z || a.facingDeg !== b.facingDeg) {
          if (actorLocked(a.id)) return h;
          moved = true;
        }
      }
      for (const p of old.props ?? []) {
        const q = next.props?.find(x => x.id === p.id);
        if (!q || geometry(p).some((v, i) => v !== geometry(q)[i])) {
          if (propLocked(p)) return h;
          moved = true;
        }
      }
      // Names, poses and part visibility must not consume the placement undo.
      if (!moved) return { ...h, scene: next };
      const dragging = currentGesture !== undefined && h.gesture === currentGesture;
      return { scene: next, before: dragging ? h.before : old, gesture: currentGesture };
    });
  }
  function undo() {
    update(h => {
      if (!h.before) return h;
      const actors = h.before.actors.map(a => {
        const current = h.scene.actors.find(x => x.id === a.id);
        return current ? { ...current, x: a.x, z: a.z, facingDeg: a.facingDeg } : a;
      });
      const props = h.before.props?.map(p => {
        const current = h.scene.props?.find(x => x.id === p.id && x.modelId === p.modelId);
        return current ? { ...current, x: p.x, z: p.z, yM: p.yM, yawDeg: p.yawDeg, scale: p.scale } : p;
      });
      const camera = { ...h.scene.camera, x: h.before.camera.x, z: h.before.camera.z };
      return { scene: { ...h.scene, actors, props, camera } };
    });
  }
  return {
    scene: history.scene, setScene, toggle, locks, actorLocked, propLocked, localOnly,
    start: () => { gesture.current = ++sequence.current; },
    stop: () => { gesture.current = undefined; },
    undo, canUndo: !!history.before,
  };
}

export function StagePositionLocks({ state }: { state: ReturnType<typeof useStagePositions> }) {
  const { scene, locks, toggle } = state;
  const shot = [
    ...scene.actors.map(a => ({ layer: 'cast' as const, id: a.id, label: a.name || a.id })),
    ...(scene.props ?? []).map(p => ({ layer: p.category === 'scene' ? 'ground' as const : 'objects' as const, id: p.id, label: p.name })),
  ];
  const count = locks.project.length + shot.filter(x => locks.shot.includes(x.layer + '/' + x.id)).length;
  const button = 'rounded border px-2 py-1 break-all aria-pressed:border-[var(--cinema-amber)] aria-pressed:text-[var(--cinema-amber)] disabled:opacity-60';
  return (
    <section aria-label="坐标保护" className="mb-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={!state.canUndo} onClick={state.undo}>撤销上次摆位</button>
        <span role="status">{count ? '坐标锁已开启 · ' + count + ' 项' : '坐标未锁定'}</span>
      </div>
      <details className="mt-1 rounded border border-[var(--cinema-border)] p-2">
        <summary className="cursor-pointer">设置坐标锁</summary>
        <p className="my-2 opacity-80">全局锁保护本项目各镜。单镜锁保留在当前分镜，两者独立。机位仍可调。</p>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="项目全局锁">
          全局
          {(Object.keys(layers) as Layer[]).map(k => (
            <button key={k} type="button" className={button} aria-pressed={locks.project.includes(k)}
              onClick={() => toggle('project', k)}>{locks.project.includes(k) && '已锁 · '}{layers[k]}</button>
          ))}
        </div>
        <div className="my-2 flex flex-wrap items-center gap-1" role="group" aria-label="本镜坐标锁">
          本镜
          {shot.map(({ layer, id, label }, index) => {
            const key = layer + '/' + id;
            const active = locks.shot.includes(key);
            return <button key={key} type="button" aria-pressed={active} className={button}
              onClick={() => toggle('shot', key)}>{index + 1}. {label}{active && ' · 已锁'}{locks.project.includes(layer) && ' · 全局保护'}</button>;
          })}
        </div>
        <p className="opacity-80">{state.localOnly ? '浏览器无法保存锁定设置，关闭后请重新核对。' : '仅保留在当前浏览器标签页，不影响协作者。切换锁定设置会清空撤销记录。'}</p>
      </details>
    </section>
  );
}
