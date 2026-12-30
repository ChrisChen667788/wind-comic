import type { LensId } from './cinematography';
import { poseHeightFactor } from './pose-skeleton';
import { cameraFrame } from './stage-lens';
import { projectScene, STAGE_CAM_HEIGHT_RANGE, type StageCamera, type StageScene } from './stage-blocking';

/**
 * Dolly to keep the chosen actor at the same horizontal mark and projected height.
 * Preserve yaw and pitch. Solve both vertical endpoints in camera space, then
 * invert the camera rotation. A focal-length ratio alone is inaccurate with tilt.
 */
export function compareLens(scene: StageScene, lens: LensId, subjectId?: string): StageCamera | null {
  const { camera } = scene;
  if (!subjectId || lens === (camera.lens ?? '35')) return { ...camera, lens };
  const actor = scene.actors.find(a => a.id === subjectId);
  if (!actor || !projectScene(scene).find(a => a.id === subjectId)?.inFrame) return null;
  const h = (actor.heightM ?? 1.7) * poseHeightFactor(actor.posePreset);
  const old = cameraFrame(camera, scene.aspect);
  const next = cameraFrame({ ...camera, lens }, scene.aspect);
  const feet = old.toCam(actor.x, 0, actor.z);
  const head = old.toCam(actor.x, h, actor.z);
  if (Math.min(feet.f, head.f) < 0.1) return null;
  const bottom = feet.u / feet.f * next.tanHalfV / old.tanHalfV;
  const top = head.u / head.f * next.tanHalfV / old.tanHalfV;
  if (top - bottom < 1e-6) return null;
  const pitch = (camera.pitchDeg ?? 0) * Math.PI / 180;
  const yaw = camera.yawDeg * Math.PI / 180;
  const sin = Math.sin(pitch), cos = Math.cos(pitch);
  const depth = h * (cos - top * sin) / (top - bottom);
  if (Math.min(depth, depth + h * sin) < 0.1) return null;
  const up = bottom * depth;
  const forward = depth * cos - up * sin;
  const right = feet.r * (2 * depth + h * sin) / (feet.f + head.f) * next.tanHalfH / old.tanHalfH;
  const x = actor.x - forward * Math.sin(yaw) - right * Math.cos(yaw);
  const z = actor.z - forward * Math.cos(yaw) + right * Math.sin(yaw);
  const heightM = -depth * sin - up * cos;
  const [low, high] = STAGE_CAM_HEIGHT_RANGE;
  if (![x, z, heightM].every(Number.isFinite) || Math.abs(x) > 6 || z < -2 || z > 12 ||
      heightM < low || heightM > high) return null;
  return { ...camera, lens, x, z, heightM };
}
