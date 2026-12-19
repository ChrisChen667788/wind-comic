/** 测试用:按给定三角面手工拼一个 GLB(不依赖被测代码) */
export function makeGlb(json: Record<string, unknown>, bin: Buffer = Buffer.alloc(0)): Buffer {
  const j = Buffer.from(JSON.stringify(json));
  const body = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 0x20)]);
  const b = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + body.length + (b.length ? 8 + b.length : 0), 8);
  head.writeUInt32LE(body.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
  if (!b.length) return Buffer.concat([head, body]);
  const mid = Buffer.alloc(8);
  mid.writeUInt32LE(b.length, 0); mid.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, body, mid, b]);
}

/** 长方体(底面中心在原点)的顶点与序号 */
export function boxGeometry(w: number, h: number, d: number): { verts: number[][]; tri: number[] } {
  const x = w / 2, z = d / 2;
  const verts = [[-x, 0, -z], [x, 0, -z], [x, 0, z], [-x, 0, z], [-x, h, -z], [x, h, -z], [x, h, z], [-x, h, z]];
  const tri = [0, 1, 2, 0, 2, 3, 4, 7, 6, 4, 6, 5, 0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0];
  return { verts, tri };
}

/** 一个带索引的网格:float32 顶点 + uint16 序号;`node` 可带变换,`extra` 合并进描述段 */
export function meshGlb({ verts, tri }: { verts: number[][]; tri: number[] }, node: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): Buffer {
  const pos = Buffer.alloc(verts.length * 12), idx = Buffer.alloc(tri.length * 2);
  verts.forEach((v, i) => v.forEach((c, a) => pos.writeFloatLE(c, i * 12 + a * 4)));
  tri.forEach((i, k) => idx.writeUInt16LE(i, k * 2));
  return makeGlb({
    asset: { version: '2.0', generator: 'test' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, ...node }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: pos.length + idx.length }],
    bufferViews: [{ buffer: 0, byteLength: pos.length }, { buffer: 0, byteOffset: pos.length, byteLength: idx.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: verts.length, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: tri.length, type: 'SCALAR' }],
    ...extra,
  }, Buffer.concat([pos, idx]));
}

export const boxGlb = (w: number, h: number, d: number, node?: Record<string, unknown>, extra?: Record<string, unknown>) => meshGlb(boxGeometry(w, h, d), node, extra);
