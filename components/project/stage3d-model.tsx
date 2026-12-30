'use client';

/**
 * components/project/stage3d-model (v13.35) — 3D 视口里的一件模型。只由 stage3d-viewport 引入(three 不进首包)。
 *
 * 大小与落点走 `fitToSize` / `Placement`,与布局草图同一份换算。
 * 文件读不到时画一个同尺寸的线框方块并告诉调用方 —— 位置和大小仍然是对的,不能让整个 3D 视口跟着崩。
 */

import { Component, Suspense, useEffect, useLayoutEffect, useMemo, type ReactNode } from 'react';
import { useGLTF } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import { Box3, MeshStandardMaterial, type Mesh, type Object3D } from 'three';
import { updatePartVisibility } from '@/lib/stage-node-visibility';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { fitToSize, modelYawDeg, type Placement } from '@/lib/stage-props';

const WHITE = '#c9ccd1';

/**
 * 模型绕 Y 轴的转角(弧度)。glTF 正面是 +Z;舞台朝向 f 映射到 three 是 (sin f, 0, −cos f),
 * 把 (0,0,1) 转到那里需要 θ = π − f。人偶的正面是 −Z,所以它用的是 −f(见 mannequinYawRad)。
 */
export const modelYawRad = (at: Pick<Placement, 'yawDeg' | 'ref'>): number => Math.PI - (modelYawDeg(at.yawDeg, at.ref) * Math.PI) / 180;

function Loaded({ url, size, white, tint, hiddenNodes, onReady }: { url: string; hiddenNodes?: number[]; size: Placement['ref']['size']; white?: boolean; tint?: string; onReady: () => void }) {
  // 后两个 false:不装 Draco / Meshopt 解码器(默认会去外网 CDN 取),入库时就不收这两种压缩
  const { scene, parser } = useGLTF(url, false, false);
  const { w, h, d } = size;
  // 克隆与量尺寸只做一次:调缩放时只改外层的比例,不必把几十万面的模型再复制一遍
  const { object, min, max } = useMemo(() => {
    const object = clone(scene) as Object3D;
    object.updateMatrixWorld(true);
    const box = new Box3().setFromObject(object, true);
    return { object, min: box.min.toArray(), max: box.max.toArray() };
  }, [scene]);
  useLayoutEffect(
    () => updatePartVisibility(scene, object, parser.associations, hiddenNodes),
    [scene, object, parser, hiddenNodes],
  );
  const fit = fitToSize(min, max, { w, h, d });
  const offset = fit.origin.map((v) => -v * fit.scale) as [number, number, number];
  const material = useMemo(() => (white || tint ? new MeshStandardMaterial({ color: tint ?? WHITE, roughness: 0.85 }) : null), [white, tint]);
  useEffect(() => {
    if (!material) return;
    const before = new Map<Mesh, Mesh['material']>();
    object.traverse((o) => { const m = o as Mesh; if (m.isMesh) { before.set(m, m.material); m.material = material; } });
    return () => { for (const [m, mat] of before) m.material = mat; };
  }, [object, material]);
  useEffect(() => () => { material?.dispose(); }, [material]);
  useEffect(() => { onReady(); }, [onReady]);
  return <group position={offset} scale={fit.scale}><primitive object={object} /></group>;
}

function Placeholder({ size, failed }: { size: Placement['ref']['size']; failed?: boolean }) {
  return (
    <mesh position={[0, size.h / 2, 0]}>
      <boxGeometry args={[size.w, Math.max(size.h, 0.02), size.d]} />
      <meshBasicMaterial wireframe color={failed ? '#b43c3c' : '#7c838f'} />
    </mesh>
  );
}

class ModelBoundary extends Component<{ fallback: ReactNode; onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(err: unknown) { console.warn('[stage3d] 模型读不出来,先画成方块:', err instanceof Error ? err.message : err); this.props.onError(); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export function StageModelObject({ url, at, white, tint, onPointerDown, onState }: {
  url: string;
  at: Placement;
  white?: boolean;
  /** 人物替身:画内 / 画外与人偶同色,一眼看得出他在不在画面里 */
  tint?: string;
  onPointerDown?: (e: ThreeEvent<PointerEvent>) => void;
  onState: (url: string, state: 'ready' | 'failed') => void;
}) {
  const ready = useMemo(() => () => onState(url, 'ready'), [url, onState]);
  return (
    // 抬 2 毫米:地面网格画在 y=0,场景模型的地面与它重合会闪
    <group position={[at.x, (at.yM ?? 0) + 0.002, -at.z]} rotation={[0, modelYawRad(at), 0]} onPointerDown={onPointerDown}>
      <ModelBoundary key={url} fallback={<Placeholder size={at.ref.size} failed />} onError={() => onState(url, 'failed')}>
        <Suspense fallback={<Placeholder size={at.ref.size} />}>
          <Loaded url={url} size={at.ref.size} hiddenNodes={at.ref.hiddenNodes} white={white} tint={tint} onReady={ready} />
        </Suspense>
      </ModelBoundary>
    </group>
  );
}
