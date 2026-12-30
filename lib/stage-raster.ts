/**
 * lib/stage-raster — 把白模画进布局草图(v13.35)。纯 TS、带深度缓冲,不依赖显卡与原生包。
 *
 * 为什么服务端自己画,而不是让浏览器截 3D 画布:草图要在「保存站位」时自动重渲(那时没有画布),
 * 且同样的舞台必须渲出同样的像素(内容寻址存储靠它去重)。显卡截图两条都做不到。
 *
 * 画成什么样:浅灰块面 + 轮廓线。草图只说构图,不说画风 —— 与人物的灰块同一口径,
 * 只是比人物更浅,引擎一眼分得清谁是人、谁是景。
 *
 * 几何全部来自 `stage-lens.cameraFrame`,与提示词、3D 预览是同一台相机。
 */
import { poseOf, type StageScene } from './stage-blocking';
import { cameraFrame, type CameraFrame } from './stage-lens';
import { fitToSize, modelYawDeg, placementOf, standInPlacement, type Placement, type StageModelRef } from './stage-props';

export interface RasterMesh { parts?: import('./glb').GlbPart[]; positions: Float32Array; min: ArrayLike<number>; max: ArrayLike<number> }

/** 画布:沿光轴深度 + 面法线(相机坐标)+ 属于第几件模型(0 = 没画到) */
export class RasterBuffer {
  readonly z: Float32Array;
  readonly normal: Float32Array;
  readonly object: Uint8Array;
  /**
   * 还能试多少个像素。正常模型一张图用不到它的十分之一;几十万个铺满画面的大面叠在一起会让这一步跑上几分钟,
   * 而它在保存站位的请求里同步执行 —— 用完就停,画到哪算哪。
   */
  budget = 200_000_000;
  constructor(readonly w: number, readonly h: number) {
    this.z = new Float32Array(w * h).fill(Infinity);
    this.normal = new Float32Array(w * h * 3);
    this.object = new Uint8Array(w * h);
  }
}

const NEAR = 0.05;
/** 光从右前上方来,与 3D 预览的主光方向一致(舞台坐标;three 里是 [4, 8, 3],z 取反) */
const LIGHT: [number, number, number] = [4, 8, -3];

/** 把舞台里的一个方向转到相机坐标并归一;零向量返回 null */
function toCamDir(cam: CameraFrame, x: number, y: number, z: number): [number, number, number] | null {
  const o = cam.toCam(0, 0, 0), q = cam.toCam(x, y, z);
  const v = [q.r - o.r, q.u - o.u, q.f - o.f], l = Math.hypot(v[0], v[1], v[2]);
  return l > 0 ? [v[0] / l, v[1] / l, v[2] / l] : null;
}

/** 画一件模型:三角面 → 相机坐标 → 近裁剪 → 逐像素深度测试 */
export function rasterizeMesh(buf: RasterBuffer, mesh: RasterMesh, at: Placement, cam: CameraFrame, objectId: number): void {
  // Scope the depth bound to this draw. Callers can reuse or clear the buffer between meshes.
  const coverage = { far: Infinity, probed: false };
  const { scale, origin } = fitToSize(mesh.min, mesh.max, at.ref.size);
  const a = (modelYawDeg(at.yawDeg, at.ref) * Math.PI) / 180;
  const sin = Math.sin(a), cos = Math.cos(a);
  const p = mesh.positions;
  const W = buf.w, H = buf.h;
  const v = new Float64Array(9);   // 舞台坐标 ×3 顶点
  // Keep the original bounding box. Hiding a part must not move or re-scale the remaining geometry.
  const hidden = new Set(at.ref.hiddenNodes);
  const ranges = hidden.size ? mesh.parts?.filter(part => hidden.has(part.node)) : undefined;
  let next = 0;
  for (let i = 0; i < p.length && buf.budget > 0; i += 9) {
    if (ranges) {
      while (next < ranges.length && ranges[next].start <= i) i = Math.max(i, ranges[next++].end);
      if (i >= p.length) break;
    }
    for (let k = 0; k < 3; k++) {
      const mx = (p[i + k * 3] - origin[0]) * scale, my = (p[i + k * 3 + 1] - origin[1]) * scale, mz = (p[i + k * 3 + 2] - origin[2]) * scale;
      // glTF 正面 +Z → 舞台朝向 (sin, cos);与 3D 视口的旋转同一式(见 tests/stage-props-geometry)
      v[k * 3] = at.x - mx * cos + mz * sin;
      v[k * 3 + 1] = (at.yM ?? 0) + my;
      v[k * 3 + 2] = at.z + mx * sin + mz * cos;
    }
    const ux = v[3] - v[0], uy = v[4] - v[1], uz = v[5] - v[2], wx = v[6] - v[0], wy = v[7] - v[1], wz = v[8] - v[2];
    const normal = toCamDir(cam, uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx);
    if (!normal) continue;   // 退化成一条线的面
    const [nx, ny, nz] = normal;

    let poly = [cam.toCam(v[0], v[1], v[2]), cam.toCam(v[3], v[4], v[5]), cam.toCam(v[6], v[7], v[8])];
    if (poly.every((q) => q.f < NEAR)) continue;
    if (poly.some((q) => q.f < NEAR)) {
      const out: typeof poly = [];
      for (let k = 0; k < 3; k++) {
        const s = poly[k], e = poly[(k + 1) % 3];
        if (s.f >= NEAR) out.push(s);
        if ((s.f >= NEAR) !== (e.f >= NEAR)) {
          const t = (NEAR - s.f) / (e.f - s.f);
          out.push({ r: s.r + (e.r - s.r) * t, u: s.u + (e.u - s.u) * t, f: NEAR });
        }
      }
      poly = out;
    }
    const scr = poly.map((q) => ({ x: ((q.r / (q.f * cam.tanHalfH) + 1) / 2) * W, y: ((1 - q.u / (q.f * cam.tanHalfV)) / 2) * H, iz: 1 / q.f }));
    for (let k = 1; k + 1 < scr.length; k++) fillTriangle(buf, coverage, scr[0], scr[k], scr[k + 1], nx, ny, nz, objectId);
  }
}

interface V { x: number; y: number; iz: number }

function fillTriangle(buf: RasterBuffer, coverage: { far: number; probed: boolean }, a: V, b: V, c: V, nx: number, ny: number, nz: number, id: number): void {
  const det = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
  if (!(Math.abs(det) > 1e-12)) return;
  const x0 = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x) - 0.5)), x1 = Math.min(buf.w - 1, Math.floor(Math.max(a.x, b.x, c.x) - 0.5));
  const y0 = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y) - 0.5)), y1 = Math.min(buf.h - 1, Math.floor(Math.max(a.y, b.y, c.y) - 0.5));
  if (x1 < x0 || y1 < y0 || (buf.budget -= (x1 - x0 + 1) * (y1 - y0 + 1)) < 0) return;
  // Depth only gets closer during a draw. A triangle wholly behind even the farthest
  // occupied pixel cannot win. Keep the original work charge and a margin for the
  // edge tolerance in the barycentric test below. Equal-depth faces still take the slow path.
  if (coverage.far * Math.max(a.iz, b.iz, c.iz) < 1 - 1e-7) return;
  for (let y = y0; y <= y1; y++) {
    const py = y + 0.5;
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5;
      const wb = ((px - a.x) * (c.y - a.y) - (c.x - a.x) * (py - a.y)) / det;
      const wc = ((b.x - a.x) * (py - a.y) - (px - a.x) * (b.y - a.y)) / det;
      const wa = 1 - wb - wc;
      if (wa < -1e-9 || wb < -1e-9 || wc < -1e-9) continue;
      const z = 1 / (wa * a.iz + wb * b.iz + wc * c.iz);   // 1/深度 在屏幕上是线性的
      const i = y * buf.w + x;
      if (z >= buf.z[i]) continue;
      buf.z[i] = z;
      buf.normal[i * 3] = nx; buf.normal[i * 3 + 1] = ny; buf.normal[i * 3 + 2] = nz;
      buf.object[i] = id;
    }
  }
  // Probe at most once, after a viewport-sized face. Even one uncovered pixel
  // (Infinity) disables culling. Corner samples alone cannot rule out holes.
  if (!coverage.probed && x0 === 0 && y0 === 0 && x1 === buf.w - 1 && y1 === buf.h - 1) {
    coverage.probed = true;
    let far = 0;
    for (const depth of buf.z) {
      if (!Number.isFinite(depth)) return;
      if (depth > far) far = depth;
    }
    coverage.far = far;
  }
}

const TONE_MIN = 168, TONE_MAX = 236, EDGE = 96;
/** 相邻两个像素离对方所在平面超过这么远(米)才算断开 —— 桌面后沿与地面朝向相同,只有靠它才描得出来 */
const GAP_M = 0.04;

/**
 * 上色:按面朝向给浅灰,并在「换了物体 / 面转折 / 前后断开」处描线。
 * 朝向取绝对值 —— 很多模型的面是反的或单层的,背光一面若按负值算就是一块死黑。
 */
export function shadeRaster(buf: RasterBuffer, cam: CameraFrame, put: (x: number, y: number, tone: number, objectId: number) => void): void {
  const { w, h, z, normal: n, object: o } = buf;
  const [lx, ly, lz] = toCamDir(cam, ...LIGHT)!;
  const sx = (x: number) => ((2 * (x + 0.5)) / w - 1) * cam.tanHalfH, sy = (y: number) => (1 - (2 * (y + 0.5)) / h) * cam.tanHalfV;
  const edge = (xi: number, yi: number, xj: number, yj: number) => {
    const i = yi * w + xi, j = yj * w + xj;
    if (o[i] !== o[j]) return true;
    if (!o[i]) return false;
    const a = i * 3, b = j * 3;
    if (Math.abs(n[a] * n[b] + n[a + 1] * n[b + 1] + n[a + 2] * n[b + 2]) < 0.8) return true;
    const dx = sx(xj) * z[j] - sx(xi) * z[i], dy = sy(yj) * z[j] - sy(yi) * z[i], dz = z[j] - z[i];
    return Math.min(Math.abs(n[a] * dx + n[a + 1] * dy + n[a + 2] * dz), Math.abs(n[b] * dx + n[b + 1] * dy + n[b + 2] * dz)) > GAP_M;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if ((x + 1 < w && edge(x, y, x + 1, y)) || (y + 1 < h && edge(x, y, x, y + 1))) { put(x, y, EDGE, 0); continue; }
    const i = y * w + x;
    if (!o[i]) continue;
    const lit = Math.abs(n[i * 3] * lx + n[i * 3 + 1] * ly + n[i * 3 + 2] * lz);
    put(x, y, Math.round(TONE_MIN + (TONE_MAX - TONE_MIN) * lit), o[i]);
  }
}

/** 读不到模型文件时的替代:按尺寸画一个方块(位置与大小仍然对) */
export function boxMesh(size: { w: number; h: number; d: number }): RasterMesh {
  const x = size.w / 2, y = size.h, z = size.d / 2;
  const c = [[-x, 0, -z], [x, 0, -z], [x, 0, z], [-x, 0, z], [-x, y, -z], [x, y, -z], [x, y, z], [-x, y, z]];
  const faces = [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]];
  const positions = new Float32Array(faces.flatMap(([p, q, r, s]) => [p, q, r, p, r, s]).flatMap((i) => c[i]));
  return { positions, min: [-x, 0, -z], max: [x, y, z] };
}

export interface StageRaster {
  /** 该像素上最近的模型离镜头多远;没有模型 = Infinity */
  z: Float32Array;
  /** 画成替身模型的人物 id —— 草图不再给他们画人形灰块 */
  drawnActors: Set<string>;
  /** 人物所在的深度(米,沿光轴),与 `z` 比较决定谁挡谁 */
  depthOf(actorId: string): number;
}

/** 用替身模型画的人物:比道具深,与人形灰块同一个灰度段 */
const actorTone = (tone: number, depth: number) => {
  const near = Math.max(0, Math.min(1, 1 - depth / 12));
  return Math.round(150 - near * 90 + ((tone - TONE_MIN) / (TONE_MAX - TONE_MIN) - 0.5) * 40);
};

/**
 * 把这一镜的模型全部画上(道具、场景、人物替身)。没有任何模型时返回 null —— 草图走原来那条路,逐像素不变。
 * `meshes` 按地址取;取不到的画方块。
 */
export function rasterizeStage(
  scene: StageScene, w: number, h: number, meshes: ReadonlyMap<string, RasterMesh>,
  put: (x: number, y: number, tone: number) => void,
): StageRaster | null {
  // 设了姿态的人物不用替身:静态模型摆不出坐、跪(与 3D 预览同一规则)
  const standIns = (scene.actors || []).filter((a) => a.standIn && !poseOf(a));
  const props = scene.props || [];
  if (!props.length && !standIns.length) return null;
  const cam = cameraFrame(scene.camera, scene.aspect);
  const buf = new RasterBuffer(w, h);
  const actorIds = new Map<number, number>();   // 物体号 → 人物深度
  let id = 0;
  const draw = (ref: StageModelRef, at: Placement) => rasterizeMesh(buf, meshes.get(ref.url) ?? boxMesh(ref.size), at, cam, ++id);
  for (const p of props) draw(p, placementOf(p));
  for (const a of standIns) {
    draw(a.standIn!, standInPlacement(a));
    actorIds.set(id, cam.toCam(a.x, 0.9, a.z).f);
  }
  if (buf.budget <= 0) console.warn('[stage-raster] 模型里大面积重叠的面太多,草图只画了一部分');
  shadeRaster(buf, cam, (x, y, tone, object) => put(x, y, actorIds.has(object) ? actorTone(tone, actorIds.get(object)!) : tone));
  const depths = new Map((scene.actors || []).map((a) => [a.id, cam.toCam(a.x, (a.heightM ?? 1.7) / 2, a.z).f]));
  return { z: buf.z, drawnActors: new Set(standIns.map((a) => a.id)), depthOf: (aid) => depths.get(aid) ?? Infinity };
}
