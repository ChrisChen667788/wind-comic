import { parseLightRig } from './stage-light-rig';
import { POSE_PRESETS, type StageSketchInfo, validateStagePayload, type StageCamera, type StageScene } from './stage-blocking';

/** One tab, one account, one storyboard revision. Never save actor names, prompts or URLs. */
export function cameraDraftKey(user: string, project: string, shot: number, asset: string) {
  if (!user || !project || !asset || !Number.isSafeInteger(shot) || shot < 1) return undefined;
  return 'wind.stage.camera.v1.' + JSON.stringify([user, project, shot, asset]);
}

type Setup = Pick<StageScene, 'camera' | 'lighting' | 'lightRig'>;
const lifetime = 24 * 60 * 60 * 1000;

export function cameraSetup({camera, lighting, lightRig}: Setup): Setup {
  const { x, z, yawDeg, pitchDeg, lens, heightM } = camera;
  return { camera: { x, z, yawDeg, pitchDeg, lens, heightM }, lighting, lightRig: parseLightRig(lightRig) };
}

export const setupSignature = (s: Setup) => JSON.stringify(cameraSetup(s));

export function saveCameraDraft(key: string, baseline: Setup, scene: Setup): boolean {
  try {
    sessionStorage.setItem(key, JSON.stringify({
      at: Date.now(), base: setupSignature(baseline), setup: cameraSetup(scene),
    }));
    return true;
  } catch {
    return false;
  }
}

export function clearCameraDraft(key: string) {
  try { sessionStorage.removeItem(key); } catch { /* Access may be disabled. */ }
}

export function readCameraDraft(key: string, baseline: Setup): Setup | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw == null) return null;
    if (raw.length < 2048) {
      const {at, base, setup} = JSON.parse(raw);
      if (Number.isSafeInteger(at) && at <= Date.now() && Date.now() - at < lifetime &&
          base === setupSignature(baseline) && setup?.camera &&
          (setup.lighting == null || setup.lighting === 'warm' || setup.lighting === 'cool')) {
        const camera: StageCamera = cameraSetup(setup).camera;
        const result = validateStagePayload({camera, actors:[], lightRig:setup.lightRig}, () => false);
        if (result.ok && setupSignature(setup) !== base) {
          return {camera:result.scene.camera, lighting:setup.lighting ?? undefined, lightRig:result.scene.lightRig};
        }
      }
    }
  } catch { /* Invalid data or storage blocked. */ }
  clearCameraDraft(key);
  return null;
}

/** A confirmed empty scene is editable. A failed/stale read must never replace a saved setup. */
export function validStageSnapshot(data: unknown, shotNumber: number) {
  const input = data as { shotNumber?: number; scene?: StageScene | null; sketch?: StageSketchInfo | null } | null;
  if (!input || input.shotNumber !== shotNumber || input.scene === undefined) return null;
  const validPose = (pose: unknown) => typeof pose === 'string' && Object.hasOwn(POSE_PRESETS, pose);
  if (input.scene !== null && !validateStagePayload(input.scene, validPose).ok) return null;
  return {scene:input.scene, sketch:input.sketch ?? null};
}
