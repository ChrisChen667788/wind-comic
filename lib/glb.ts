/**
 * lib/glb — 读 GLB(v13.35)。纯函数、零依赖,服务端与浏览器都能跑。
 *
 * 用在两处:① 入库前检查(是不是真的 GLB、有没有用到我们打不开的压缩、多少面、多大);
 * ② 布局草图按真实三角面画(lib/stage-raster)。
 *
 * 为什么不直接用 three 的 GLTFLoader:它要解码贴图,服务端没有 Image / createImageBitmap;
 * 而这两处都只要几何。手写的部分只有「GLB 容器 + accessor 取数 + 节点变换」三件事。
 */

const MAGIC = 0x46546c67, CHUNK_JSON = 0x4e4f534a, CHUNK_BIN = 0x004e4942;
/** 面数上限:再多浏览器里拖动会卡,草图也要画很久 */
export const GLB_MAX_TRIANGLES = 500_000;
/**
 * 工作量上限。文件里写的数量都不可信:几十 MB 的文件可以声称有上亿个序号,或让上万个图元反复读同一段数据,
 * 必须在分配内存**之前**就拦下(审查实测:30MB 的文件曾让解析峰值到 1.26GB)。
 */
/** 节点访问(glTF 规定节点是树;有环或被重复引用成指数展开的在这里停下) */
const MAX_NODE_VISITS = 20_000;
const MAX_PRIMITIVE_VISITS = 50_000;
/** 取数总量(元素个数):50 万个不共享顶点的面是 150 万个顶点 + 150 万个序号 */
const MAX_ELEMENTS = GLB_MAX_TRIANGLES * 8;
const MAX_JSON_BYTES = 10 * 1024 * 1024;

/**
 * 「必须支持」列表里允许出现的扩展:只影响材质外观、读不懂也不影响几何的,以及 GLTFLoader 自带支持的。
 * Draco / Meshopt / KTX2 要额外的解码器(默认从外网 CDN 取),不收,让用户导出时关掉压缩。
 */
const REQUIRED_OK = new Set(['KHR_texture_transform', 'KHR_mesh_quantization', 'EXT_texture_webp', 'EXT_texture_avif', 'KHR_lights_punctual', 'EXT_mesh_gpu_instancing']);
const COMPRESSION_HINT: Record<string, string> = {
  KHR_draco_mesh_compression: 'Draco 网格压缩', EXT_meshopt_compression: 'Meshopt 压缩', KHR_texture_basisu: 'KTX2 贴图压缩',
};

export interface GlbStats {
  triangles: number;
  textures: number;
  materials: number;
  /** 模型自己的坐标系里的包围盒 */
  min: [number, number, number];
  max: [number, number, number];
  generator?: string;
}

/** Half-open float offsets in positions, including any descendants. Index is local to this GLB. */
export interface GlbPart { node: number; name: string; start: number; end: number }

export interface GlbMesh extends GlbStats {
  parts?: GlbPart[];
  /** 每 9 个数一个三角形(三个顶点的 xyz),已应用节点变换 */
  positions: Float32Array;
}

export type GlbResult = { ok: true; mesh: GlbMesh } | { ok: false; error: string };

class GlbError extends Error {}
const fail = (m: string): never => { throw new GlbError(m); };

type Mat = number[];   // 列主序 4×4,与 glTF 一致
const IDENT: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mul(a: Mat, b: Mat): Mat {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}

const nums = (v: unknown, n: number): number[] | null =>
  Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? v as number[] : null;

function nodeMatrix(n: any): Mat {
  const m = nums(n.matrix, 16);
  if (m) return m;
  const [tx, ty, tz] = nums(n.translation, 3) || [0, 0, 0];
  const [x, y, z, w] = nums(n.rotation, 4) || [0, 0, 0, 1];
  const [sx, sy, sz] = nums(n.scale, 3) || [1, 1, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

const COMPONENT: Record<number, { size: number; max: number; get: (v: DataView, o: number) => number }> = {
  5120: { size: 1, max: 127, get: (v, o) => v.getInt8(o) },
  5121: { size: 1, max: 255, get: (v, o) => v.getUint8(o) },
  5122: { size: 2, max: 32767, get: (v, o) => v.getInt16(o, true) },
  5123: { size: 2, max: 65535, get: (v, o) => v.getUint16(o, true) },
  5125: { size: 4, max: 4294967295, get: (v, o) => v.getUint32(o, true) },
  5126: { size: 4, max: 1, get: (v, o) => v.getFloat32(o, true) },
};
const TYPE_N: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

const isInt = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

const tooMany = () => fail(`面数超过 ${GLB_MAX_TRIANGLES / 10_000} 万,浏览器里会很卡 —— 请先减面(Blender 的 Decimate 修改器)`);

/** 取一个 accessor 的全部分量(已按 normalized 还原);越界 / 稀疏的直接报错。`budget` 在分配之前扣 */
function readAccessor(json: any, bin: DataView, index: unknown, type: string, budget: { elements: number }): Float64Array {
  const acc = isInt(index) ? json.accessors?.[index] : undefined;
  if (!acc) fail('网格引用了不存在的数据');
  const comp = COMPONENT[acc.componentType];
  const n = TYPE_N[acc.type];
  if (!comp || acc.type !== type || !isInt(acc.count)) fail('网格数据的格式不认识');
  if (acc.sparse) fail('用了稀疏网格数据,导出时请关掉');
  const view = json.bufferViews?.[acc.bufferView];
  if (!view || (view.buffer ?? 0) !== 0) fail('网格数据不在文件内');
  if ((budget.elements -= acc.count) < 0) tooMany();
  const stride = view.byteStride || comp.size * n;
  const start = (view.byteOffset || 0) + (acc.byteOffset || 0);
  const end = acc.count ? start + stride * (acc.count - 1) + comp.size * n : start;
  if (![stride, start, end].every(isInt) || end > bin.byteLength || end > (view.byteOffset || 0) + view.byteLength) fail('文件不完整:网格数据超出了文件末尾');
  const out = new Float64Array(acc.count * n);
  const k = acc.normalized && acc.componentType !== 5126 ? 1 / comp.max : 1;
  for (let i = 0; i < acc.count; i++) for (let j = 0; j < n; j++) out[i * n + j] = comp.get(bin, start + i * stride + j * comp.size) * k;
  return out;
}

/** 三角面的顶点序号;点和线不算面 */
function triangleIndices(mode: number, count: number, idx: Float64Array | null): number[] {
  const at = (i: number) => (idx ? idx[i] : i);
  const out: number[] = [];
  if (mode === 4) for (let i = 0; i + 2 < count; i += 3) out.push(at(i), at(i + 1), at(i + 2));
  else if (mode === 5) for (let i = 0; i + 2 < count; i++) out.push(at(i), at(i + (i % 2 ? 2 : 1)), at(i + (i % 2 ? 1 : 2)));
  else if (mode === 6) for (let i = 1; i + 1 < count; i++) out.push(at(0), at(i), at(i + 1));
  return out;
}

function parse(buf: Uint8Array): GlbMesh {
  if (buf.byteLength < 20) fail('不是 GLB 文件');
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint32(0, true) !== MAGIC) fail('不是 GLB 文件(请导出为 .glb,不是 .gltf / .obj / .fbx)');
  if (dv.getUint32(4, true) !== 2) fail('只支持 glTF 2.0 的 GLB');
  const total = dv.getUint32(8, true);
  if (total > buf.byteLength) fail('文件不完整,可能没传完');

  let json: any = null;
  let bin: DataView = new DataView(new ArrayBuffer(0));
  for (let o = 12; o + 8 <= total;) {
    const len = dv.getUint32(o, true), type = dv.getUint32(o + 4, true);
    if (o + 8 + len > total) fail('文件不完整,可能没传完');
    if (type === CHUNK_JSON && !json) {
      if (len > MAX_JSON_BYTES) fail('GLB 的描述段过大');
      try { json = JSON.parse(new TextDecoder().decode(buf.subarray(o + 8, o + 8 + len))); } catch { fail('GLB 的描述段损坏'); }
    } else if (type === CHUNK_BIN && !bin.byteLength) bin = new DataView(buf.buffer, buf.byteOffset + o + 8, len);
    o += 8 + len;
  }
  if (!json || typeof json !== 'object') fail('GLB 的描述段损坏');

  for (const ext of Array.isArray(json.extensionsRequired) ? json.extensionsRequired : []) {
    if (REQUIRED_OK.has(ext) || /^KHR_materials_/.test(String(ext))) continue;
    fail(COMPRESSION_HINT[ext] ? `用了 ${COMPRESSION_HINT[ext]},这里打不开 —— 导出时请关掉压缩` : `需要不支持的扩展:${String(ext).slice(0, 40)}`);
  }
  // 外部文件:GLB 应当自包含。放行的话,每个看这个项目的人的浏览器都会去请求那个地址
  const external = (items: unknown) => Array.isArray(items)
    ? items.filter(item => typeof item?.uri === 'string' && !item.uri.startsWith('data:')).length
    : 0;
  const buffers = external(json.buffers), images = external(json.images);
  if (buffers || images) fail(`引用外部文件，网格数据 ${buffers} 份、贴图 ${images} 张。请把资源嵌入 GLB 后重新选择。`);

  const scene = json.scenes?.[json.scene ?? 0];
  if (!scene) fail('文件里没有场景');
  const chunks: Float64Array[] = [];
  let triangles = 0, visits = 0, primitives = 0;
  const budget = { elements: MAX_ELEMENTS };
  const cache = new Map<string, { pos: Float64Array; tri: number[] }>();
  const parts: GlbPart[] = [];
  const stack: { node: unknown; m: Mat; finish?: GlbPart }[] = [];
  // 入栈时就计数:一个节点可以声称有上百万个子节点
  const push = (nodes: unknown, m: Mat) => {
    const list = Array.isArray(nodes) ? nodes : [];
    if ((visits += list.length) > MAX_NODE_VISITS) fail('节点层级异常(太多或互相引用)');
    for (const node of list) stack.push({ node, m });
  };
  push(scene.nodes, IDENT);
  while (stack.length) {
    const { node, m, finish } = stack.pop()!;
    if (finish) { finish.end = triangles * 9; continue; }
    const n = isInt(node) ? json.nodes?.[node] : undefined;
    if (!n) fail('场景引用了不存在的节点');
    const world = mul(m, nodeMatrix(n));
    const label = typeof n.name === 'string' ? n.name.trim().slice(0, 80) : '';
    if (label && isInt(node)) {
      const part = { node, name: label, start: triangles * 9, end: 0 };
      parts.push(part);
      stack.push({ node, m, finish: part });
    }
    push(n.children, world);
    const mesh = isInt(n.mesh) ? json.meshes?.[n.mesh] : undefined;
    // 蒙皮网格的顶点由骨骼定位、忽略节点自身变换(glTF 规范);静止姿态下等于网格原坐标
    const t = isInt(n.skin) ? IDENT : world;
    const prims = Array.isArray(mesh?.primitives) ? mesh.primitives : [];
    if ((primitives += prims.length) > MAX_PRIMITIVE_VISITS) fail('网格分块太多 —— 请先在三维软件里合并');
    for (const [pi, prim] of prims.entries()) {
      const key = `${n.mesh}/${pi}`;
      let g = cache.get(key);
      if (!g) {
        const pos = readAccessor(json, bin, prim?.attributes?.POSITION, 'VEC3', budget);
        const idx = prim.indices === undefined ? null : readAccessor(json, bin, prim.indices, 'SCALAR', budget);
        g = { pos, tri: triangleIndices(prim.mode ?? 4, idx ? idx.length : pos.length / 3, idx) };
        cache.set(key, g);
      }
      const { pos, tri } = g;
      triangles += tri.length / 3;
      if (triangles > GLB_MAX_TRIANGLES) tooMany();
      const out = new Float64Array(tri.length * 3);
      for (let i = 0; i < tri.length; i++) {
        const v = tri[i] * 3;
        if (v + 2 >= pos.length) fail('网格的顶点序号越界');
        const x = pos[v], y = pos[v + 1], z = pos[v + 2];
        out[i * 3] = t[0] * x + t[4] * y + t[8] * z + t[12];
        out[i * 3 + 1] = t[1] * x + t[5] * y + t[9] * z + t[13];
        out[i * 3 + 2] = t[2] * x + t[6] * y + t[10] * z + t[14];
      }
      chunks.push(out);
    }
  }
  if (!triangles) fail('文件里没有可显示的面');

  const positions = new Float32Array(triangles * 9);
  let o = 0;
  for (const c of chunks) { positions.set(c, o); o += c.length; }
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    const a = i % 3, v = positions[i];
    if (!Number.isFinite(v)) fail('网格里有无效坐标');
    if (v < min[a]) min[a] = v;
    if (v > max[a]) max[a] = v;
  }
  if (!(Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) > 0)) fail('模型没有体积');
  const generator = typeof json.asset?.generator === 'string' ? json.asset.generator.slice(0, 80) : undefined;
  const named = parts.filter((part) => part.end > part.start);
  return { ...(named.length ? { parts: named } : {}), triangles, materials: Array.isArray(json.materials) ? json.materials.length : 0, textures: Array.isArray(json.images) ? json.images.length : 0, min, max, positions, ...(generator ? { generator } : {}) };
}

/** 解析 GLB;任何问题都变成一句用户看得懂的话,不抛 */
export function readGlb(buf: Uint8Array): GlbResult {
  try {
    return { ok: true, mesh: parse(buf) };
  } catch (e) {
    return { ok: false, error: e instanceof GlbError ? e.message : 'GLB 文件损坏,读不出内容' };
  }
}
