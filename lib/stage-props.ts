/**
 * lib/stage-props — 导演台上的道具与场景模型(v13.35)。纯函数,零依赖,浏览器里也跑。
 *
 * 一件模型在舞台上只记「哪个模型、放哪、朝哪、多大」。文件本身在素材库(或自带的白模)里,
 * 同一个模型可以反复摆进不同镜头、不同项目 —— 用过的不必再花钱生成一次。
 *
 * ## 分工
 * - **道具**(桌子、路灯、车):位置关系进提示词 + 体检 + 布局草图 + 3D 预览;
 * - **场景**(房间、街巷):只进布局草图和 3D 预览,**不进提示词** —— 环境是什么以剧本的场景描述为准,
 *   白模只负责空间关系,两边各说一遍会打架。
 *
 * ## 包围盒只用来说话,不用来画
 * 提示词、体检、平面预览按包围盒投影(不需要读模型文件,拖动时能跟手);
 * 布局草图按模型的真实三角面画(lib/stage-raster)—— 路灯的包围盒是个大方块,照着画就是一堵墙。
 */
import type { StageActor, StageScene } from './stage-blocking';
import { cameraFrame, thirdsOf } from './stage-lens';

/** 舞台上引用一个模型所需的全部信息。存快照而不只存 id:素材从库里删掉后,已经摆好的镜头不受影响 */
export const MAX_HIDDEN_NODES = 128;
export interface StageModelRef {
  /** Visibility is local to this placement, never stored on the shared model. */
  hiddenNodes?: number[];
  /** 自带白模 `builtin:<key>`,或素材库里的 id */
  modelId: string;
  /** 模型文件地址;只认站内地址(见 isStageModelUrl) */
  url: string;
  name: string;
  /** 实际尺寸(米):宽(左右)、高、深(前后) */
  size: { w: number; h: number; d: number };
  /** 模型自己的正面偏了多少度(0 / 90 / 180 / 270)。glTF 约定正面朝 +Z,不守约定的模型靠它转正 */
  yawOffsetDeg?: number;
  /** 白模:3D 里统一用灰色材质画 */
  white?: boolean;
  /** 实心 / 镂空:门框、栏杆、路灯这类从正面看大半是空的,不当成「会挡住脸」 */
  solid?: boolean;
}

export interface StageProp extends StageModelRef {
  id: string;
  category: 'prop' | 'scene';
  /** 英文名,进提示词;没填就不进(中文会被视频模型当成画面文字渲染出来) */
  en?: string;
  x: number;
  z: number;
  /** 离地高度(米);桌上的杯子用 */
  yM?: number;
  /** 朝向(度),与人物 facingDeg 同一约定:0 = 朝远处,180 = 朝机位起始方向 */
  yawDeg: number;
  /** 在实际尺寸上再缩放;缺省 1 */
  scale?: number;
}

/** 一镜最多摆几件 */
export const STAGE_MAX_PROPS = 16;
export const STAGE_PROP_EN_MAX = 60;
const PROP_NAME_MAX = 40;
/** 道具摆位范围(米)。场景模型常比片场大,放宽一些 */
const POS_LIMIT = 50;
const SCALE_RANGE: [number, number] = [0.05, 20];
const ELEVATION_RANGE: [number, number] = [0, 20];
const SIZE_MAX_M = 300;
/** 近裁剪面(米):相机站在房间里时,身后的墙要从这里切开,否则投影会翻到画面另一侧 */
const NEAR_M = 0.05;

/**
 * 模型地址只认两种:自带白模 `/stage-models/<key>.glb`,素材库文件 `/api/serve-file?key=<内容哈希>`。
 * 舞台数据由每个能看这个项目的人的浏览器加载 —— 放任意外链等于让别人的浏览器去访问它。
 */
export function isStageModelUrl(url: unknown): url is string {
  return typeof url === 'string'
    && (/^\/stage-models\/[a-z0-9-]{1,60}\.glb$/.test(url) || /^\/api\/serve-file\?key=[a-f0-9]{32}$/.test(url));
}

/** 英文名的合法字符:与提示词同一口径,非 ASCII 一律不收 */
export const isPromptEn = (s: string): boolean => /^[A-Za-z0-9 ,.'()/&-]+$/.test(s);

type Checked<T> = { ok: true; value: T } | { ok: false; error: string };
const bad = (error: string): { ok: false; error: string } => ({ ok: false, error });
const inRange = (v: unknown, [lo, hi]: [number, number]): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;

/** 校验模型引用。只拿认识的字段 —— 请求体里多带的东西不落库 */
export function validateModelRef(raw: unknown, what: string): Checked<StageModelRef> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  if (typeof r.modelId !== 'string' || !/^[A-Za-z0-9:_-]{1,80}$/.test(r.modelId)) return bad(`${what}缺少有效的模型 id`);
  if (!isStageModelUrl(r.url)) return bad(`${what}的模型地址不是站内文件`);
  const name = typeof r.name === 'string' ? r.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, PROP_NAME_MAX) : '';
  if (!name) return bad(`${what}缺少名字`);
  const s = r.size || {};
  const dims = [s.w, s.h, s.d];
  if (!dims.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= SIZE_MAX_M) || !dims.some((v) => v > 0)) {
    return bad(`${what}的尺寸无效(需要宽、高、深,单位米)`);
  }
  const out: StageModelRef = { modelId: r.modelId, url: r.url, name, size: { w: s.w, h: s.h, d: s.d } };
  if (r.yawOffsetDeg !== undefined && r.yawOffsetDeg !== null && r.yawOffsetDeg !== 0) {
    if (![90, 180, 270].includes(r.yawOffsetDeg)) return bad(`${what}的正面修正只能是 0 / 90 / 180 / 270 度`);
    out.yawOffsetDeg = r.yawOffsetDeg;
  }
  if (r.hiddenNodes !== undefined) {
    const ids: unknown = r.hiddenNodes;
    if (!Array.isArray(ids) || ids.length > MAX_HIDDEN_NODES ||
        !ids.every(id => Number.isSafeInteger(id) && id >= 0 && id <= 0xffffffff))
      return bad(`${what}的隐藏部件无效，最多隐藏 ${MAX_HIDDEN_NODES} 个节点`);
    if (ids.length) out.hiddenNodes = Array.from(new Set<number>(ids));
  }
  if (r.white === true) out.white = true;
  if (r.solid === true) out.solid = true;
  return { ok: true, value: out };
}

/** 校验整组道具;缺省 / null 视为没摆 */
export function validateStageProps(raw: unknown): Checked<StageProp[]> {
  if (raw === undefined || raw === null) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return bad('道具数据必须是数组');
  if (raw.length > STAGE_MAX_PROPS) return bad(`一镜最多摆 ${STAGE_MAX_PROPS} 件模型,收到 ${raw.length} 件`);
  const ids = new Set<string>();
  const out: StageProp[] = [];
  for (const [i, p] of raw.entries()) {
    const what = `第 ${i + 1} 件模型`;
    const ref = validateModelRef(p, what);
    if (!ref.ok) return ref;
    if (typeof p.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(p.id)) return bad(`${what}缺少有效的 id`);
    if (ids.has(p.id)) return bad(`模型 id 重复:${p.id}`);
    ids.add(p.id);
    if (p.category !== 'prop' && p.category !== 'scene') return bad(`${what}的分类只能是道具或场景`);
    const pos: [number, number] = [-POS_LIMIT, POS_LIMIT];
    if (!inRange(p.x, pos) || !inRange(p.z, pos)) return bad(`${what}的位置无效(x / z,米,±${POS_LIMIT})`);
    if (!inRange(p.yawDeg, [-360, 360])) return bad(`${what}的朝向必须是数字(度)`);
    const prop: StageProp = { ...ref.value, id: p.id, category: p.category, x: p.x, z: p.z, yawDeg: p.yawDeg };
    if (p.yM !== undefined && p.yM !== null && p.yM !== 0) {
      if (!inRange(p.yM, ELEVATION_RANGE)) return bad(`${what}的离地高度必须在 0–${ELEVATION_RANGE[1]} 米之间`);
      prop.yM = p.yM;
    }
    if (p.scale !== undefined && p.scale !== null && p.scale !== 1) {
      if (!inRange(p.scale, SCALE_RANGE)) return bad(`${what}的缩放必须在 ${SCALE_RANGE[0]}–${SCALE_RANGE[1]} 之间`);
      prop.scale = p.scale;
    }
    const en = typeof p.en === 'string' ? p.en.replace(/\s+/g, ' ').trim() : '';
    if (en) {
      if (en.length > STAGE_PROP_EN_MAX) return bad(`${what}的英文名超过 ${STAGE_PROP_EN_MAX} 个字符`);
      if (!isPromptEn(en)) return bad(`${what}的英文名只能用英文 —— 它会进提示词,中文会被视频模型当成画面文字画出来`);
      prop.en = en;
    }
    out.push(prop);
  }
  return { ok: true, value: out };
}

/** 摆在舞台上的实际尺寸(米) */
export function propSizeM(p: Pick<StageProp, 'size' | 'scale'>): { w: number; h: number; d: number } {
  const k = p.scale ?? 1;
  return { w: p.size.w * k, h: p.size.h * k, d: p.size.d * k };
}

/** 模型在舞台上的总朝向(度)= 摆放朝向 + 正面修正 */
export const modelYawDeg = (yawDeg: number, ref: Pick<StageModelRef, 'yawOffsetDeg'>): number => yawDeg + (ref.yawOffsetDeg ?? 0);

/** 地面上的四个角(俯视图用),顺序连成一圈 */
export function propFootprint(p: StageProp): [number, number][] {
  const { w, d } = propSizeM(p);
  const a = (modelYawDeg(p.yawDeg, p) * Math.PI) / 180;
  const fx = Math.sin(a), fz = Math.cos(a);         // 正面方向
  const rx = Math.cos(a), rz = -Math.sin(a);        // 侧面方向
  return ([[1, 1], [1, -1], [-1, -1], [-1, 1]] as const).map(([i, j]) => [
    p.x + (rx * w * i + fx * d * j) / 2,
    p.z + (rz * w * i + fz * d * j) / 2,
  ]);
}

/**
 * 把模型(任意大小、任意原点)放进给定尺寸:等比缩放到最长边对齐,水平居中、底部落地。
 * 3D 视口与布局草图共用 —— 各算一遍,两边的桌子就会差一截。
 */
export function fitToSize(min: ArrayLike<number>, max: ArrayLike<number>, size: { w: number; h: number; d: number }) {
  const native = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const target = [size.w, size.h, size.d];
  let axis = 0;
  for (const i of [1, 2]) if (native[i] > native[axis]) axis = i;
  const scale = native[axis] > 0 ? target[axis] / native[axis] : 1;
  return {
    scale: scale > 0 && Number.isFinite(scale) ? scale : 1,
    /** 模型坐标系里的「底面中心」;先减掉它再缩放 */
    origin: [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2] as [number, number, number],
  };
}

export interface Placement { x: number; z: number; yM?: number; yawDeg: number; ref: Pick<StageModelRef, 'size' | 'yawOffsetDeg' | 'hiddenNodes'> }

/** 道具 → 摆放参数(含缩放) */
export const placementOf = (p: StageProp): Placement => ({ x: p.x, z: p.z, yM: p.yM, yawDeg: p.yawDeg, ref: { size: propSizeM(p), yawOffsetDeg: p.yawOffsetDeg, hiddenNodes: p.hiddenNodes } });

/**
 * 人物替身怎么摆:身高对齐这个人物的身高(缺省 1.7 米),朝向跟人物;没设朝向就正对机位起始方向。
 * 3D 视口与布局草图共用。
 */
export function standInPlacement(a: Pick<StageActor, 'x' | 'z' | 'heightM' | 'facingDeg' | 'standIn'>): Placement {
  const ref = a.standIn!;
  const k = ref.size.h > 0 ? (a.heightM ?? 1.7) / ref.size.h : 1;
  return {
    x: a.x, z: a.z,
    yawDeg: typeof a.facingDeg === 'number' && Number.isFinite(a.facingDeg) ? a.facingDeg : 180,
    ref: { size: { w: ref.size.w * k, h: ref.size.h * k, d: ref.size.d * k }, yawOffsetDeg: ref.yawOffsetDeg, hiddenNodes: ref.hiddenNodes },
  };
}

export interface ProjectedProp {
  id: string;
  name: string;
  category: 'prop' | 'scene';
  en?: string;
  inFrame: boolean;
  /** 包围盒在画面里的轮廓(已按画框裁好),归一化坐标:右 +1 / 上 +1 */
  poly: [number, number][];
  /** 占画面的比例 0–1 */
  coverage: number;
  thirds: ReturnType<typeof thirdsOf>;
  /** 机位到模型中心的水平距离(米) */
  distanceM: number;
  /** 模型离镜头最近处沿光轴的深度(米);机位在模型里面时为近裁剪面 */
  nearM: number;
  /** 机位在包围盒里 */
  cameraInside: boolean;
  solid: boolean;
}

type P2 = [number, number];

function convexHull(pts: P2[]): P2[] {
  const s = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (s.length < 3) return s;
  const cross = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: P2[]) => {
    const out: P2[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(s), ...half(s.reverse())];
}

/** 用画框 [-1,1]² 裁凸多边形 */
function clipToFrame(poly: P2[]): P2[] {
  let out = poly;
  for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1]] as const) {
    const input = out;
    out = [];
    const inside = (p: P2) => p[axis] * sign <= 1;
    for (let i = 0; i < input.length; i++) {
      const a = input[i], b = input[(i + 1) % input.length];
      if (inside(a)) out.push(a);
      if (inside(a) !== inside(b)) {
        const t = (sign - a[axis]) / (b[axis] - a[axis]);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    if (!out.length) break;
  }
  return out;
}

const area = (p: P2[]) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;

/** 占画面不到万分之一的当作不在画内(只擦到一个角的不值得写进提示词) */
const MIN_COVERAGE = 1e-4;

/** 把道具 / 场景的包围盒投到画面上 */
export function projectProps(scene: Pick<StageScene, 'camera' | 'aspect' | 'props'>): ProjectedProp[] {
  const props = scene.props || [];
  if (!props.length) return [];
  const cam = scene.camera;
  const frame = cameraFrame(cam, scene.aspect);
  const camH = cam.heightM ?? 1.6;
  return props.map((p) => {
    const { h } = propSizeM(p);
    const foot = propFootprint(p);
    const y0 = p.yM ?? 0;
    const corners = [...foot.map(([x, z]) => frame.toCam(x, y0, z)), ...foot.map(([x, z]) => frame.toCam(x, y0 + h, z))];
    const front = corners.filter((c) => c.f >= NEAR_M);
    // 与近裁剪面相交的棱:补上交点,否则半个身子在镜头后面的模型轮廓会少一截
    const edges: [number, number][] = [];
    for (let i = 0; i < 4; i++) edges.push([i, (i + 1) % 4], [i + 4, ((i + 1) % 4) + 4], [i, i + 4]);
    for (const [i, j] of edges) {
      const a = corners[i], b = corners[j];
      if ((a.f >= NEAR_M) === (b.f >= NEAR_M)) continue;
      const t = (NEAR_M - a.f) / (b.f - a.f);
      front.push({ r: a.r + (b.r - a.r) * t, u: a.u + (b.u - a.u) * t, f: NEAR_M });
    }
    const poly = front.length >= 3
      ? clipToFrame(convexHull(front.map((c): P2 => [c.r / (c.f * frame.tanHalfH), c.u / (c.f * frame.tanHalfV)])))
      : [];
    const coverage = poly.length >= 3 ? area(poly) / 4 : 0;
    const inFrame = coverage > MIN_COVERAGE;
    const xs = poly.map((q) => q[0]);
    const mid = inFrame ? (Math.min(...xs) + Math.max(...xs)) / 2 : 0;
    // 机位在不在包围盒里:把机位转回模型自己的坐标系
    const a = (modelYawDeg(p.yawDeg, p) * Math.PI) / 180;
    const dx = cam.x - p.x, dz = cam.z - p.z;
    const s = propSizeM(p);
    const cameraInside = Math.abs(dx * Math.cos(a) - dz * Math.sin(a)) < s.w / 2
      && Math.abs(dx * Math.sin(a) + dz * Math.cos(a)) < s.d / 2
      && camH > y0 && camH < y0 + h;
    return {
      id: p.id, name: p.name, category: p.category, ...(p.en ? { en: p.en } : {}),
      inFrame, poly: inFrame ? poly : [], coverage: Number(coverage.toFixed(4)),
      thirds: thirdsOf(mid, inFrame),
      distanceM: Number(Math.hypot(dx, dz).toFixed(3)),
      nearM: Number(Math.min(...(front.length ? front : corners).map((c) => c.f)).toFixed(3)),
      cameraInside, solid: p.solid === true,
    };
  });
}

/** 点在凸多边形里(含边) */
export function insidePoly(poly: P2[], x: number, y: number): boolean {
  if (poly.length < 3) return false;
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (Math.abs(c) < 1e-9) continue;
    if (sign === 0) sign = Math.sign(c);
    else if (Math.sign(c) !== sign) return false;
  }
  return true;
}

interface ActorOnScreen { id: string; name?: string; inFrame: boolean; screenX: number; screenTop: number; screenBottom: number; distanceM: number }

/** 哪件道具挡住了谁的脸 —— 只看实心的道具(门框、栏杆后面站人是正常构图) */
export function propsHidingFaces(props: ProjectedProp[], actors: ActorOnScreen[]): { prop: ProjectedProp; actor: ActorOnScreen }[] {
  const out: { prop: ProjectedProp; actor: ActorOnScreen }[] = [];
  for (const a of actors) {
    if (!a.inFrame) continue;
    const faceY = a.screenTop - (a.screenTop - a.screenBottom) * 0.09;   // 头部中心,与草图里头的位置同一比例
    const prop = props.find((p) => p.category === 'prop' && p.solid && p.inFrame && p.nearM < a.distanceM - 0.2 && insidePoly(p.poly, a.screenX, faceY));
    if (prop) out.push({ prop, actor: a });
  }
  return out;
}

/** 模型与人物的前后关系:比画内所有人都近 = 前景,都远 = 背景,否则看挨着谁 */
function depthRelation(p: ProjectedProp, scene: Pick<StageScene, 'actors' | 'props'>, shown: ActorOnScreen[]): { kind: 'foreground' | 'background' | 'beside' | 'none'; who?: string } {
  if (!shown.length) return { kind: 'none' };
  const src = (scene.props || []).find((q) => q.id === p.id)!;
  const near = shown
    .map((s) => ({ s, a: (scene.actors || []).find((x: StageActor) => x.id === s.id)! }))
    .map(({ s, a }) => ({ s, d: Math.hypot(a.x - src.x, a.z - src.z) }))
    .sort((x, y) => x.d - y.d)[0];
  if (near.d <= 1.5) return { kind: 'beside', who: near.s.name || near.s.id };
  const ds = shown.map((s) => s.distanceM);
  if (p.distanceM < Math.min(...ds) - 0.4) return { kind: 'foreground' };
  if (p.distanceM > Math.max(...ds) + 0.4) return { kind: 'background' };
  return { kind: 'none' };
}

const POS_EN: Record<string, string> = {
  left: 'at frame left', 'center-left': 'left of center', center: 'at frame center',
  'center-right': 'right of center', right: 'at frame right', 'off-frame': '',
};
const POS_CN: Record<string, string> = {
  left: '画面左侧', 'center-left': '中偏左', center: '画面中央', 'center-right': '中偏右', right: '画面右侧', 'off-frame': '画外',
};

/** 进提示词的道具句(英文);没有可说的返回空串。只说画内的、填了英文名的道具 */
export function propsDirective(scene: StageScene, shownActors: ActorOnScreen[], projected = projectProps(scene)): string {
  const parts = projected
    .filter((p) => p.category === 'prop' && p.inFrame && p.en)
    .sort((a, b) => a.distanceM - b.distanceM)
    .map((p) => {
      const rel = depthRelation(p, scene, shownActors);
      const tail = rel.kind === 'beside' ? ` next to ${rel.who}` : rel.kind === 'none' ? '' : ` in the ${rel.kind}`;
      return `${p.en} ${POS_EN[p.thirds]}${tail}`;
    });
  return parts.length ? `Set pieces: ${parts.join('; ')}` : '';
}

/** 给界面看的中文说明 */
export function describePropsCn(scene: StageScene, shownActors: ActorOnScreen[], projected = projectProps(scene)): string {
  const parts = projected.filter((p) => p.category === 'prop' && p.inFrame).map((p) => {
    const rel = depthRelation(p, scene, shownActors);
    const tail = rel.kind === 'beside' ? `,挨着${rel.who}` : rel.kind === 'foreground' ? ',前景' : rel.kind === 'background' ? ',背景' : '';
    return `${p.name}在${POS_CN[p.thirds]}${tail}`;
  });
  return parts.length ? `道具:${parts.join(';')}。` : '';
}

/** 会影响布局草图的那部分(改了就要重渲、旧分镜要标待重渲);名字不算 */
export function propsFingerprint(props: StageProp[] | undefined): string {
  return JSON.stringify((props || []).map((p) => [p.url, p.category, p.x, p.z, p.yM ?? 0, modelYawDeg(p.yawDeg, p), propSizeM(p), p.en ?? '', [...(p.hiddenNodes ?? [])].sort((a,b) => a-b)]));
}
