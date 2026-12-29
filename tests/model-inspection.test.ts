import { it, expect } from 'vitest';
import { readGlb } from '@/lib/glb';
import { inspectModel } from '@/lib/model-inspection';
import { boxGlb } from './helpers/make-glb';
it('counts declared materials separately from embedded images without mutating the GLB', () => {
  const file = boxGlb(
    2,
    1,
    1,
    {},
    { materials: [{}, {}, {}], images: [{ uri: 'data:image/png;base64,AA==' }] },
  );
  const before = Buffer.from(file);
  const read = readGlb(file);
  if (!read.ok) throw new Error(read.error);
  expect(inspectModel(read.mesh, file.byteLength)).toMatchObject({
    triangles: 12,
    materials: 3,
    images: 1,
    tips: [],
    risk: '较低',
  });
  expect(file.equals(before)).toBe(true);
});
it('reports resource counts without revealing external addresses, leaving the original intact', () => {
  const file = boxGlb(
    1,
    2,
    1,
    {},
    {
      buffers: [{ uri: 'https://example.invalid/bin' }],
      images: [{ uri: 'private/a.jpg' }, { uri: 'private/b.png' }, { uri: 'data:image/png;base64,AA==' }],
    },
  );
  const before = Buffer.from(file);
  const report = readGlb(file);
  if (report.ok) throw new Error('unexpected success');
  expect(report.error).toContain('网格数据 1 份、贴图 2 张');
  expect(report.error).not.toMatch(/example|private|https/);
  expect(file.equals(before)).toBe(true);
});
it('separates advisory limits from import limits', () => {
  const edge = { triangles: 50000, materials: 16, textures: 8 };
  const bytes = 10 * 1024 * 1024;
  expect(inspectModel(edge, bytes).tips).toEqual([]);
  expect(inspectModel({ ...edge, triangles: 50001 }, bytes).risk).toBe('需留意');
  expect(inspectModel({ ...edge, triangles: 200001 }, bytes).risk).toBe('较高');
  const high = inspectModel({ triangles: 60000, materials: 17, textures: 9 }, bytes + 1);
  expect(high.risk).toBe('较高');
  expect(high.tips).toHaveLength(4);
});

it('shows nonzero sizes for small GLBs and makes a crossed warning threshold visible', () => {
  const mesh = { triangles: 12, materials: 1, textures: 0 };
  expect(inspectModel(mesh, 2048).fileSize).toBe('2 KiB');
  expect(inspectModel(mesh, 10 * 1024 ** 2).fileSize).toBe('10 MiB');
  expect(inspectModel(mesh, 10 * 1024 ** 2 + 1).fileSize).toBe('> 10 MiB');
  expect(inspectModel(mesh, 30 * 1024 ** 2 + 1).fileSize).toBe('> 30 MiB');
});
