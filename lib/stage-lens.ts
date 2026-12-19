/**
 * lib/stage-lens — 导演台的**那台相机**(v13.35 从 stage-blocking 抽出)。纯函数,零依赖。
 *
 * 为什么单独一层:v13.35 起除了人物,道具 / 场景模型也要投影(提示词、体检、平面预览、布局草图四处)。
 * 镜头参数只能有一份 —— 道具那边另写一遍视角换算,画面里桌子和人就会对不上。
 * stage-blocking 原样再导出这些函数,老调用方不用改。
 */
import type { LensId } from './cinematography';

export const LENS_MM: Record<string, number> = {
  '18': 18, '24': 24, '35': 35, '50': 50, '85': 85, '100': 100, anamorphic: 40,
};

/** 35mm 全画幅的长边(毫米) */
export const SENSOR_LONG_MM = 36;

/**
 * 按画幅算等效传感器尺寸(v12.439)——**长边固定 36mm**。
 *
 * 为什么是长边而不是对角线:16:9 是对全画幅的上下裁切,宽度仍是 36mm(与 3:2 同一个水平视角);
 * 竖拍就是把机身转 90°,长边变成了高。于是同一支 35mm 镜头,16:9 水平 54.4°,9:16 水平 32.3°。
 * 按对角线固定会得出 9:16 水平 33.7°、1:1 边长 30.6mm(比 3:2 的短边还窄),都与直觉和实拍不符。
 *
 * 缺省(无画幅)返回 36×24,与修前一致。
 */
export function sensorDims(aspect?: string | null): { sW: number; sH: number } {
  const m = typeof aspect === 'string' ? aspect.trim().match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/) : null;
  const r = m ? Number(m[1]) / Number(m[2]) : NaN;
  if (!(r > 0) || !Number.isFinite(r)) return { sW: 36, sH: 24 };
  return r >= 1 ? { sW: SENSOR_LONG_MM, sH: SENSOR_LONG_MM / r } : { sW: SENSOR_LONG_MM * r, sH: SENSOR_LONG_MM };
}

/**
 * v12.439:按画幅给出画面像素尺寸 —— 草图 PNG 与导演台预览共用。
 *
 * 宽高比取自 `sensorDims`(同一个解析器),**不另解析一次画幅字符串**:
 * 若草图按 16:9 出图而几何按 36×24 投影,人会被横向拉宽,和提示词里的景别对不上。
 * 面积固定(默认 960×540),于是 16:9→960×540、9:16→540×960、1:1→720×720,与修前三档完全一致。
 */
export function frameSize(aspect?: string | null, area = 960 * 540): { width: number; height: number } {
  const { sW, sH } = sensorDims(aspect);
  const r = sW / sH;
  return { width: Math.round(Math.sqrt(area * r)), height: Math.round(Math.sqrt(area / r)) };
}

/** 水平视角(度) */
export function horizontalFovDeg(lens: LensId | undefined, aspect?: string | null): number {
  const f = LENS_MM[String(lens || '35')] ?? 35;
  return (2 * Math.atan(sensorDims(aspect).sW / (2 * f)) * 180) / Math.PI;
}

/** 垂直视角(度)—— 画幅高 24mm。v12.317 草图要按真实透视画,故须分开算。 */
export function verticalFovDeg(lens: LensId | undefined, aspect?: string | null): number {
  const f = LENS_MM[String(lens || '35')] ?? 35;
  return (2 * Math.atan(sensorDims(aspect).sH / (2 * f)) * 180) / Math.PI;
}

/** 归一化横向位置 → 三分位 */
export function thirdsOf(screenX: number, inFrame: boolean): 'left' | 'center-left' | 'center' | 'center-right' | 'right' | 'off-frame' {
  if (!inFrame) return 'off-frame';
  if (screenX <= -0.55) return 'left';
  if (screenX <= -0.18) return 'center-left';
  if (screenX < 0.18) return 'center';
  if (screenX < 0.55) return 'center-right';
  return 'right';
}

export interface LensCamera { x: number; z: number; heightM?: number; yawDeg: number; pitchDeg?: number; lens?: LensId }

/** 相机坐标:`r` 向右,`u` 向上,`f` 沿光轴向前(米) */
export interface CamPoint { r: number; u: number; f: number }

export interface CameraFrame {
  toCam(x: number, y: number, z: number): CamPoint;
  tanHalfH: number;
  tanHalfV: number;
}

/**
 * 把舞台坐标变到相机坐标(v13.35)。与 `projectScene` 同一套旋转顺序(先朝向、再绕相机横轴转俯仰 = three 的 YXZ);
 * tests/stage-props-geometry.test.ts 逐点对拍 `projectScene` 与 three.PerspectiveCamera。
 * 画面归一化坐标 = (r / (f·tanHalfH), u / (f·tanHalfV)),只对 f > 0 的点有意义。
 */
export function cameraFrame(camera: LensCamera, aspect?: string | null): CameraFrame {
  const yaw = (camera.yawDeg * Math.PI) / 180;
  const pitch = ((Number.isFinite(camera.pitchDeg) ? (camera.pitchDeg as number) : 0) * Math.PI) / 180;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const h = camera.heightM ?? 1.6;
  return {
    toCam(x, y, z) {
      const dx = x - camera.x, dz = z - camera.z, dy = y - h;
      const fwd = dx * sy + dz * cy;
      return { r: dx * cy - dz * sy, u: dy * cp - fwd * sp, f: fwd * cp + dy * sp };
    },
    tanHalfH: Math.tan((horizontalFovDeg(camera.lens, aspect) * Math.PI) / 360),
    tanHalfV: Math.tan((verticalFovDeg(camera.lens, aspect) * Math.PI) / 360),
  };
}
