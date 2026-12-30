import { describe, it, expect } from 'vitest';
import { Group, Object3D } from 'three';
import { boxGlb } from './helpers/make-glb';
import { readGlb } from '@/lib/glb';
import { RasterBuffer, rasterizeMesh } from '@/lib/stage-raster';
import { cameraFrame } from '@/lib/stage-lens';
import { updatePartVisibility } from '@/lib/stage-node-visibility';
import { placementOf, validateStageProps } from '@/lib/stage-props';
import { BUILTIN_MODELS, placeModel } from '@/lib/stage-models';
import { switchPropGrade } from '@/lib/stage-grade';

const prop = placeModel(
  BUILTIN_MODELS.find((m) => m.category === 'prop')!,
  [],
);
describe('stage model parts', () => {
  it('preserves identity and deduplicates valid node IDs', () => {
    const item = { ...prop, hiddenNodes: [2, 2, 0] };
    const r = validateStageProps([item]);
    expect(r.ok && r.value[0].hiddenNodes).toEqual([2, 0]);
    expect(placementOf(item).ref.hiddenNodes).toEqual([2, 2, 0]);
  });
  it.each([{ ids: [1.1] }, { ids: [-1] }, { ids: '2' }, { ids: [null] }, { ids: new Array(129).fill(3) }])(
    'rejects invalid selections',
    ({ ids }) => {
      expect(validateStageProps([{ ...prop, hiddenNodes: ids }]).ok).toBe(false);
    },
  );
  it('does not apply node IDs from a previous mesh when switching grades', () => {
    const a = {
      ...BUILTIN_MODELS.find((m) => m.category === 'prop')!,
      builtin: false,
      id: 'a',
      modelGroup: '车',
    };
    const b = { ...a, id: 'b', grade: 'fine' as const };
    const changed = switchPropGrade({ ...placeModel(a, []), hiddenNodes: [0] }, [a, b], b.id);
    expect(changed.modelId).toBe(b.id);
    expect(changed.hiddenNodes).toBeUndefined();
  });
  it('omits only selected triangle ranges, keeping the full bounding box when a sibling disappears', () => {
    const result = readGlb(
      boxGlb(
        0.5,
        1,
        0.5,
        {},
        {
          nodes: [
            { name: '车', children: [1, 2, 3] },
            { name: '门', mesh: 0, translation: [-1, 0, 0] },
            { name: '门', mesh: 0, translation: [1, 0, 0] },
            { name: '空节点' },
          ],
        },
      ),
    );
    if (!result.ok) throw new Error(result.error);
    const mesh = result.mesh;
    expect(mesh.parts?.map((p) => [p.node, p.start, p.end])).toEqual([
      [0, 0, 216],
      [2, 0, 108],
      [1, 108, 216],
    ]);
    const render = (hiddenNodes?: number[]) => {
      const buf = new RasterBuffer(200, 200);
      rasterizeMesh(
        buf,
        mesh,
        { x: 0, z: 5, yawDeg: 0, ref: { size: { w: 2.5, h: 1, d: 0.5 }, hiddenNodes } },
        cameraFrame({ x: 0, z: 0, heightM: 0.5, yawDeg: 0, pitchDeg: 0 }, '1:1'),
        1,
      );
      return buf.object;
    };
    const all = render(),
      a = render([1]),
      b = render([2]);
    expect(a.includes(1)).toBe(true);
    expect(b.includes(1)).toBe(true);
    expect(all.every((id, i) => id === a[i] + b[i])).toBe(true);
    expect(render([0, 2]).includes(1)).toBe(false);
    expect(render([900]).every((id, i) => id === all[i])).toBe(true);
  });
  it('changes one clone and restores visibility, leaving cached objects untouched', () => {
    const shared = new Group();
    shared.add(new Object3D(), new Object3D());
    const associations = new Map<Object3D, { nodes: number }>(
      shared.children.map((o, i) => [o, { nodes: i }]),
    );
    const a = shared.clone(),
      b = shared.clone();
    const reset = updatePartVisibility(shared, a, associations, [1]);
    expect(a.children.map((n) => n.visible)).toEqual([true, false]);
    expect(shared.children.every((n) => n.visible)).toBe(true);
    expect(b.children.every((n) => n.visible)).toBe(true);
    reset?.();
    expect(a.children.every((n) => n.visible)).toBe(true);
  });
});
