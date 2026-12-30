import { revisionGroup } from './model-revision';
import { toModelRef, type StageModel, type ModelCategory } from './stage-models';
import type { StageModelRef, StageProp } from './stage-props';

const order = { white: 0, rough: 1, fine: 2 };
export function gradeOptions(items: StageModel[], ref: StageModelRef, category: ModelCategory) {
  const origin = items.find(
    (m) => m.id === ref.modelId && m.url === ref.url && m.category === category && !m.builtin,
  );
  if (!origin) return [];
  const group = revisionGroup(origin);
  if (
    !origin.modelGroup &&
    !items.some((m) => m.modelGroup === group && !m.builtin && m.category === category)
  )
    return [];
  return items
    .filter((m) => !m.builtin && m.category === category && revisionGroup(m) === group)
    .sort(
      (a, b) => order[a.grade] - order[b.grade] || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    );
}
// Replace only the model snapshot. An omitted optional flag on the new mesh must clear the old value.
export function switchPropGrade(prop: StageProp, items: StageModel[], id: string): StageProp {
  const model = gradeOptions(items, prop, prop.category).find((m) => m.id === id);
  if (!model || model.id === prop.modelId) return prop;
  const { white, solid, yawOffsetDeg, hiddenNodes, ...current } = prop;
  return { ...current, ...toModelRef(model) };
}
