import { projectScene, type StageActor, type StageCamera, type StageScene } from './stage-blocking';
import { horizontalFovDeg } from './stage-lens';
import { poseHeightFactor } from './pose-skeleton';

type Point = { x: number; z: number };
const deg = 180 / Math.PI;
const normalize = (angle: number) => ((angle % 360 + 540) % 360) - 180;

/** Signed distance to the dialogue line in metres. Coincident marks have no axis. */
export function axisDistance(a: Point, b: Point, p: Point): number | null {
  const dx = b.x - a.x, dz = b.z - a.z;
  const length = Math.hypot(dx, dz);
  if (!Number.isFinite(length) || length < 0.2) return null;
  const distance = (dx * (p.z - a.z) - dz * (p.x - a.x)) / length;
  return Number.isFinite(distance) ? distance : null;
}

export function reversePair(scene: StageScene, first: string, second: string) {
  const a = scene.actors.find(actor => actor.id === first);
  const b = scene.actors.find(actor => actor.id === second);
  if (!a || !b || first === second) return { error: '请选择两位不同的演员。' } as const;
  const axis = axisDistance(a, b, scene.camera);
  if (axis === null) return { error: '两个站位太近，请拉开至少 20 厘米。' } as const;
  // An exact tie must give the same physical side if the two selectors are reversed.
  const side = Math.abs(axis) < 1e-6 ? (first < second ? -1 : 1) : Math.sign(axis);
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const ux = (b.x - a.x) / length, uz = (b.z - a.z) / length;
  const lens = scene.camera.lens ?? '35';
  const half = horizontalFovDeg(lens, scene.aspect) / 2;
  const heightM = scene.camera.heightM ?? 1.6;

  function place(target: StageActor, shoulder: StageActor, sign: number): StageCamera | undefined {
    // Look back past the opposite actor. Search on one side only, never silently cross the axis at a wall.
    for (const back of [1.35, 0.9, 0.55, 0.25]) {
      for (const offset of [0.9, 0.65, 0.4, 0.25]) {
        const x = shoulder.x + sign * ux * back - side * uz * offset;
        const z = shoulder.z + sign * uz * back + side * ux * offset;
        if (Math.abs(x) > 6 || z < -2 || z > 12) continue;
        const bearing = (p: Point) => Math.atan2(p.x - x, p.z - z) * deg;
        const angle = bearing(target);
        const delta = normalize(bearing(shoulder) - angle);
        const yawDeg = normalize(angle + Math.sign(delta) * Math.min(Math.abs(delta) / 2, 0.32 * half));
        const aim = (target.heightM ?? 1.7) * poseHeightFactor(target.posePreset) * 0.74;
        const pitchDeg = Math.atan2(aim - heightM, Math.hypot(target.x - x, target.z - z)) * deg;
        const camera = { x, z, yawDeg, heightM, pitchDeg, lens };
        const [primary, other] = projectScene({ ...scene, camera, actors: [target, shoulder] });
        if (primary.inFrame && Math.abs(primary.screenX) < 0.8 && primary.screenX * other.screenX < 0) return camera;
      }
    }
  }
  const forward = place(a, b, 1), reverse = place(b, a, -1);
  if (!forward || !reverse) return { error: '视线轴同侧的空间不足，请把人物移离边界或调整机位高度。' } as const;
  return { cameras: [forward, reverse], side } as const;
}
