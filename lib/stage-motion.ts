import type { StageCamera } from './stage-blocking';
import { LENS_MM } from './stage-lens';

export const motionMarks = ['start','hold','end'] as const;
export type MotionMark = typeof motionMarks[number];
export type CameraPath = Record<MotionMark,StageCamera> & {
  durationMs: number;
  pauseMs: number;
  easing: 'linear' | 'smooth';
};

export function keyCamera(camera: StageCamera): Required<StageCamera> {
  const { x,z,yawDeg,heightM=1.6,pitchDeg=0,lens='35' } = camera;
  return { x,z,yawDeg,heightM,pitchDeg,lens };
}

function parseCamera(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const camera = keyCamera(value as StageCamera);
  const {x,z,yawDeg,heightM,pitchDeg,lens} = camera;
  if (![x,z,yawDeg,heightM,pitchDeg].every(Number.isFinite) ||
      Math.abs(x)>6 || z < -2 || z>12 || Math.abs(yawDeg)>180 ||
      heightM < 0.2 || heightM > 4 || Math.abs(pitchDeg)>89 ||
      typeof lens!=='string' || !Object.hasOwn(LENS_MM,lens)) return null;
  return camera;
}

export function parseCameraPath(input: unknown): CameraPath | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as CameraPath;
  const {durationMs,pauseMs,easing} = raw;
  if (!Number.isSafeInteger(durationMs) || durationMs<500 || durationMs>120000 ||
      !Number.isSafeInteger(pauseMs) || pauseMs<0 || pauseMs>durationMs-200 ||
      (easing!=='linear' && easing!=='smooth')) return null;
  const [start, hold, end] = motionMarks.map(key => parseCamera(raw[key]));
  if (!start || !hold || !end) return null;
  return {start,hold,end,durationMs,pauseMs,easing};
}

const wrap = (deg:number) => (((deg + 180) % 360 + 360) % 360) - 180;

/** Sample absolute time. A discrete focal preset switches at its destination mark. */
export function cameraAt(path: CameraPath, ms: number): StageCamera {
  const { start, hold, end, durationMs, pauseMs } = path;
  if (!Number.isFinite(ms) || ms<=0) return keyCamera(start);
  if (ms >= durationMs) return keyCamera(end);
  const leg = (durationMs-pauseMs)/2;
  if (ms>=leg && ms<=leg+pauseMs) return keyCamera(hold);
  const first = ms<leg;
  const a = keyCamera(first ? start : hold), b = keyCamera(first ? hold : end);
  const t = (first ? ms : ms-leg-pauseMs)/leg;
  const u = path.easing==='linear' ? t : t*t*(3-2*t);
  const lerp = (from:number,to:number) => from+(to-from)*u;
  return { x:lerp(a.x,b.x), z:lerp(a.z,b.z), heightM:lerp(a.heightM,b.heightM),
    pitchDeg:lerp(a.pitchDeg,b.pitchDeg),yawDeg:wrap(a.yawDeg+wrap(b.yawDeg-a.yawDeg)*u), lens:a.lens };
}
