import type { Object3D } from 'three';

/** Map node indices from the shared loader to the corresponding objects of just one clone. */
export function updatePartVisibility(
  source: Object3D,
  instance: Object3D,
  associations: { get(object: Object3D): { nodes?: number } | undefined },
  hidden?: readonly number[],
) {
  if (!hidden?.length || source === instance) return;
  const ids = new Set(hidden);
  const changed: Object3D[] = [];
  const pending: [Object3D, Object3D][] = [[source, instance]];
  while (pending.length) {
    const [original, copy] = pending.pop()!;
    const id = associations.get(original)?.nodes;
    if (id !== undefined && ids.has(id) && copy.visible && copy !== original) {
      copy.visible = false;
      changed.push(copy);
    }
    for (let i = 0; i < original.children.length; i++) {
      if (copy.children[i]) pending.push([original.children[i], copy.children[i]]);
    }
  }
  return () => {
    for (const child of changed) child.visible = true;
  };
}
