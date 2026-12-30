/**
 * lib/stage-model-render — 模型的缩略图与「实不实心」(v13.35)。服务端用,与布局草图同一个光栅器。
 *
 * 缩略图在服务端画:不要求上传者的浏览器有 WebGL,同一个文件永远得到同一张图。
 */
import { cameraFrame, type CameraFrame } from './stage-lens';
import { RasterBuffer, rasterizeMesh, shadeRaster, type RasterMesh } from './stage-raster';
import type { StageModel } from './stage-models';
import { encodePNG } from './stage-sketch';

const BG = 248;

/** 画一张缩略图都超出工作量 —— 入库时就拒掉,否则每次渲草图都要付一遍这个代价 */
export class ModelTooHeavy extends Error {}

/** 3/4 侧前方、略俯视;场景从敞开的正面往里看 */
export function renderModelThumb(mesh: RasterMesh, category: 'character' | 'scene' | 'prop', px = 320, yawOffsetDeg = 0): Buffer {
  const s = [0, 1, 2].map((i) => mesh.max[i] - mesh.min[i]);
  const cam = modelCamera(category, yawOffsetDeg % 180 ? [s[2], s[1], s[0]] : s);
  return drawModel(mesh, { w: s[0], h: s[1], d: s[2] }, yawOffsetDeg, cam, px);
}

// Keep both ground planes at y=0. Independent thumbnail fitting would hide differences in physical size.
export function renderModelPair(
  left: StageModel, right: StageModel, leftMesh: RasterMesh, rightMesh: RasterMesh,
): [Buffer, Buffer] {
  const bounds = ({ size: { w, h, d }, yawOffsetDeg }: StageModel) =>
    yawOffsetDeg % 180 ? [d, h, w] : [w, h, d];
  const l = bounds(left), r = bounds(right);
  const cam = modelCamera(left.category, l.map((v, i) => Math.max(v, r[i])));
  return [
    drawModel(leftMesh, left.size, left.yawOffsetDeg, cam, 400),
    drawModel(rightMesh, right.size, right.yawOffsetDeg, cam, 400),
  ];
}

function modelCamera(category: StageModel['category'], s: number[]) {
  const radius = Math.hypot(s[0], s[1], s[2]) / 2;
  const az = ((category === 'scene' ? 14 : category === 'character' ? 18 : 32) * Math.PI) / 180;
  const pitch = category === 'scene' ? -38 : category === 'character' ? -6 : -20;
  const dist = radius * 3.4;
  const flat = dist * Math.cos((pitch * Math.PI) / 180);
  // 模型正面朝相机(yaw 180);相机绕到侧前方
  const camera = { x: Math.sin(az) * flat, z: -Math.cos(az) * flat, heightM: s[1] / 2 - dist * Math.sin((pitch * Math.PI) / 180), yawDeg: -(az * 180) / Math.PI, pitchDeg: pitch };
  return fitFrame(cameraFrame(camera, '1:1'), s, 1 / radius);
}

function drawModel(mesh: RasterMesh, size: StageModel['size'], yawOffsetDeg: number, cam: CameraFrame, px: number) {
  const buf = new RasterBuffer(px, px);
  rasterizeMesh(buf, mesh, { x: 0, z: 0, yawDeg: 180, ref: { size, yawOffsetDeg } }, cam, 1);
  if (buf.budget <= 0) throw new ModelTooHeavy('模型里大面积重叠的面太多,画不动 —— 请先在三维软件里清理重叠面');
  const rgb = new Uint8Array(px * px * 3).fill(BG);
  shadeRaster(buf, cam, (x, y, tone) => rgb.fill(tone, (y * px + x) * 3, (y * px + x) * 3 + 3));
  return encodePNG(px, px, rgb);
}

/**
 * 把取景框收到刚好装下整个模型(四周留 6%),并把模型当成约 1 米来画 ——
 * 近裁剪面与描线阈值都是按米定的,厘米级或百米级的原始坐标不换算会画不出来。
 */
function fitFrame(cam: CameraFrame, s: number[], k: number): CameraFrame {
  let l = Infinity, r = -Infinity, b = Infinity, t = -Infinity;
  for (const x of [-0.5, 0.5]) for (const y of [0, 1]) for (const z of [-0.5, 0.5]) {
    const p = cam.toCam(x * s[0], y * s[1], z * s[2]);
    l = Math.min(l, p.r / p.f); r = Math.max(r, p.r / p.f); b = Math.min(b, p.u / p.f); t = Math.max(t, p.u / p.f);
  }
  const cx = (l + r) / 2, cy = (b + t) / 2, half = (Math.max(r - l, t - b) / 2) * 1.06;
  return { toCam: (x, y, z) => { const p = cam.toCam(x, y, z); return { r: (p.r - cx * p.f) * k, u: (p.u - cy * p.f) * k, f: p.f * k }; }, tanHalfH: half, tanHalfV: half };
}

/**
 * 从正面和侧面看,包围盒里有多少是真有东西的(0–1,取较小的那个,所以与模型朝哪放无关)。
 * 门框、栏杆、路灯很低;柜子、汽车接近 1。「挡住脸」只对实心的报 ——
 * 按包围盒报,站在门框后面也会被说成挡脸。
 */
export function solidFill(mesh: RasterMesh, n = 96): number {
  const s = [0, 1, 2].map((i) => Math.max(mesh.max[i] - mesh.min[i], 1e-9));
  const size = { w: s[0], h: s[1], d: s[2] };
  const far = Math.max(...s) * 1000;
  const look = (yawDeg: number, width: number) => {
    // 极远的长焦 ≈ 正交投影
    const frame: CameraFrame = { toCam: (x, y, z) => ({ r: x, u: y - s[1] / 2, f: z + far }), tanHalfH: width / 2 / far, tanHalfV: s[1] / 2 / far };
    const buf = new RasterBuffer(n, n);
    rasterizeMesh(buf, mesh, { x: 0, z: 0, yawDeg, ref: { size } }, frame, 1);
    let hit = 0;
    for (const o of buf.object) if (o) hit++;
    return hit / (n * n);
  };
  return Math.min(look(180, s[0]), look(90, s[2]));
}

export const SOLID_MIN_FILL = 0.6;
