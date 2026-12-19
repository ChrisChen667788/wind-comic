/**
 * v13.35 —— GLB 读取(入库检查 + 草图取网格)。参照物是 three 的 GLTFLoader:3D 视口真正用的就是它。
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import fs from 'node:fs';
import { readGlb } from '@/lib/glb';
import { boxGeometry, boxGlb, makeGlb, meshGlb } from './helpers/make-glb';

const ok = (b: Uint8Array) => { const r = readGlb(b); if (!r.ok) throw new Error(r.error); return r.mesh; };
const err = (b: Uint8Array) => { const r = readGlb(b); return r.ok ? '' : r.error; };
async function threeBox(b: Buffer) {
  // 拷进本环境的 ArrayBuffer:Buffer 底下那块来自 Node 主环境,GLTFLoader 的 instanceof 认不出
  const gltf = await new GLTFLoader().parseAsync(new Uint8Array(b).buffer, '');
  gltf.scene.updateMatrixWorld(true);
  let triangles = 0;
  gltf.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) triangles += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3; });
  const box = new THREE.Box3().setFromObject(gltf.scene, true);
  return { min: box.min.toArray(), max: box.max.toArray(), triangles };
}
const near = (a: ArrayLike<number>, b: ArrayLike<number>) => { for (let i = 0; i < 3; i++) expect(a[i]).toBeCloseTo(b[i], 4); };

describe('与 GLTFLoader 读出同一个模型', () => {
  it.each([
    ['原样', {}],
    ['平移 + 旋转 + 不等比缩放', { translation: [3, -2, 5], rotation: [0.1830127, 0.5, 0.1830127, 0.8264], scale: [2, 0.5, 1.5] }],
    ['矩阵写法', { matrix: [0, 2, 0, 0, -2, 0, 0, 0, 0, 0, 2, 0, 1, 2, 3, 1] }],
  ])('节点变换:%s', async (_n, node) => {
    const b = boxGlb(1.2, 0.75, 0.8, node);
    const m = ok(b), t = await threeBox(b);
    near(m.min, t.min); near(m.max, t.max);
    expect(m.triangles).toBe(t.triangles);
  });

  it('自带的白模:每一件都与 three 量出来的一样', async () => {
    const files = fs.readdirSync('public/stage-models').filter((f) => f.endsWith('.glb'));
    expect(files.length).toBeGreaterThan(20);
    for (const f of files) {
      const b = fs.readFileSync(`public/stage-models/${f}`);
      const m = ok(b), t = await threeBox(b);
      near(m.min, t.min); near(m.max, t.max);
      expect(m.triangles, f).toBe(t.triangles);
    }
  });

  it('子节点叠加父节点的变换;同一网格被两个节点用算两次', async () => {
    const b = meshGlb(boxGeometry(1, 1, 1), { translation: [10, 0, 0], children: [1] }, { nodes: [{ mesh: 0, translation: [10, 0, 0], children: [1] }, { mesh: 0, translation: [0, 5, 0] }] });
    const m = ok(b), t = await threeBox(b);
    near(m.min, t.min); near(m.max, t.max);
    expect(m.triangles).toBe(24);
  });

  it('量化坐标(KHR_mesh_quantization 的归一化 int16)按比例还原', () => {
    const { verts, tri } = boxGeometry(1, 1, 1);
    const pos = Buffer.alloc(verts.length * 8), idx = Buffer.alloc(tri.length * 2);
    verts.forEach((v, i) => v.forEach((c, a) => pos.writeInt16LE(Math.round(c * 32767), i * 8 + a * 2)));
    tri.forEach((i, k) => idx.writeUInt16LE(i, k * 2));
    const m = ok(makeGlb({
      asset: { version: '2.0' }, extensionsRequired: ['KHR_mesh_quantization'], scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
      buffers: [{ byteLength: pos.length + idx.length }],
      bufferViews: [{ buffer: 0, byteLength: pos.length, byteStride: 8 }, { buffer: 0, byteOffset: pos.length, byteLength: idx.length }],
      accessors: [{ bufferView: 0, componentType: 5122, normalized: true, count: 8, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' }],
    }, Buffer.concat([pos, idx])));
    near(m.min, [-0.5, 0, -0.5]); near(m.max, [0.5, 1, 0.5]);
    expect(m.triangles).toBe(12);
  });

  it('三角带与三角扇展开成三角形;点和线不算面', () => {
    const quad = { verts: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]], tri: [0, 1, 2, 3] };
    const mode = (m: number) => meshGlb(quad, {}, { meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: m }] }] });
    expect(ok(mode(5)).triangles).toBe(2);
    expect(ok(mode(6)).triangles).toBe(2);
    expect(err(mode(1))).toMatch(/没有可显示的面/);
  });
});

describe('坏文件:给一句看得懂的话,不抛', () => {
  const box = boxGlb(1, 1, 1);
  const ext = (extensionsRequired: string[]) => boxGlb(1, 1, 1, {}, { extensionsRequired });
  it.each([
    ['不是 GLB', Buffer.from('hello world, this is not a glb file'), /不是 GLB/],
    ['空文件', Buffer.alloc(0), /不是 GLB/],
    ['没传完', box.subarray(0, box.length - 40), /没传完/],
    ['Draco 压缩', ext(['KHR_draco_mesh_compression']), /Draco.*关掉压缩/],
    ['Meshopt 压缩', ext(['EXT_meshopt_compression']), /Meshopt/],
    ['不认识的必需扩展', ext(['VENDOR_magic']), /VENDOR_magic/],
    ['外部贴图(会让别人的浏览器去访问)', boxGlb(1, 1, 1, {}, { images: [{ uri: 'https://evil.example/t.png' }] }), /外部文件/],
    ['没有场景', boxGlb(1, 1, 1, {}, { scenes: [] }), /没有场景/],
    ['节点互相引用', boxGlb(1, 1, 1, {}, { nodes: [{ mesh: 0, children: [0] }] }), /节点层级异常/],
    ['数据越界', boxGlb(1, 1, 1, {}, { accessors: [{ bufferView: 0, componentType: 5126, count: 9999, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' }] }), /超出了文件末尾/],
    ['序号越界', meshGlb({ verts: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], tri: [0, 1, 9] }), /序号越界/],
    ['坐标是 NaN', meshGlb({ verts: [[0, 0, 0], [NaN, 0, 0], [0, 1, 0]], tri: [0, 1, 2] }), /无效坐标/],
    ['缩成一个点', boxGlb(1, 1, 1, { scale: [0, 0, 0] }), /没有体积/],
    ['描述段不是对象', makeGlb(null as any), /损坏/],
  ])('%s', (_n, buf, msg) => { expect(err(buf)).toMatch(msg); });

  it('只影响材质的必需扩展照收', () => { expect(ok(ext(['KHR_materials_unlit', 'KHR_texture_transform'])).triangles).toBe(12); });

  /** 描述段声称的数量都是假的 / 放大的:必须在分配内存之前拦下 */
  const bomb = (over: Record<string, unknown>, bin: Buffer) => makeGlb({ asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], buffers: [{ byteLength: bin.length }], ...over }, bin);
  it.each([
    ['2000 万个单字节序号的三角带(20MB 文件,展开要 1GB)', () => {
      const bin = Buffer.alloc(20_000_064);
      return bomb({
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 5 }] }],
        bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 64, byteLength: 20_000_000 }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { bufferView: 1, componentType: 5121, count: 20_000_000, type: 'SCALAR' }],
      }, bin);
    }, /面数超过/],
    ['上万个图元反复读同一段 100 万顶点', () => bomb({
      meshes: [{ primitives: Array.from({ length: 10_000 }, () => ({ attributes: { POSITION: 0 }, indices: 1 })) }],
      bufferViews: [{ buffer: 0, byteLength: 12_000_000 }, { buffer: 0, byteLength: 12 }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 1_000_000, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }],
    }, Buffer.alloc(12_000_000)), /面数超过/],
    ['一个节点声称有 100 万个子节点', () => bomb({ nodes: [{ children: new Array(1_000_000).fill(1) }, {}] }, Buffer.alloc(4)), /节点层级异常/],
    ['节点不多,但每个都挂几万个空图元', () => bomb({ nodes: Array.from({ length: 5000 }, (_, i) => ({ mesh: 0, children: i < 4999 ? [i + 1] : [] })), meshes: [{ primitives: new Array(40_000).fill({ attributes: { POSITION: 0 }, mode: 0 }) }], bufferViews: [{ buffer: 0, byteLength: 12 }], accessors: [{ bufferView: 0, componentType: 5126, count: 1, type: 'VEC3' }] }, Buffer.alloc(12)), /网格分块太多/],
  ])('恶意文件:%s → 拒收,不吃内存也不耗时', (_n, build, msg) => {
    const buf = build();
    const t = performance.now(), heap = process.memoryUsage();
    expect(err(buf)).toMatch(msg);
    const after = process.memoryUsage();
    expect(performance.now() - t).toBeLessThan(1500);
    expect((after.heapUsed + after.arrayBuffers - heap.heapUsed - heap.arrayBuffers) / 1e6, 'MB').toBeLessThan(250);
  });

  it('面数超限:靠重复引用撑大的也算得出来,且很快停下', () => {
    const nodes = [{ children: Array.from({ length: 15000 }, (_, i) => i + 1) }, ...Array.from({ length: 15000 }, () => ({ mesh: 0 }))];
    const big = boxGeometry(1, 1, 1);
    const tri = Array.from({ length: 4 }, () => big.tri).flat();     // 48 面 × 15000 个节点 = 72 万
    expect(err(meshGlb({ verts: big.verts, tri }, {}, { nodes }))).toMatch(/面数超过 50 万/);
  });
});
