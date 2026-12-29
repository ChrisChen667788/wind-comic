import { expect, it, vi, afterEach } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import { gradeOptions, switchPropGrade } from '@/lib/stage-grade';
import {
  toModelRef,
  placeModel,
  type StageModel,
  type ModelGrade,
  type ModelCategory,
} from '@/lib/stage-models';
import { validateStageProps, placementOf } from '@/lib/stage-props';
import { StageGradePicker } from '@/components/project/stage-grade-picker';

const model = (
  grade: ModelGrade,
  category: ModelCategory = 'prop',
  over: Partial<StageModel> = {},
): StageModel => ({
  id: category + '-' + grade,
  name: '窗框',
  category,
  grade,
  modelGroup: '老宅',
  tags: [],
  promptEn: 'frame',
  url: '/api/serve-file?key=' + { white: 'a', rough: 'b', fine: 'c' }[grade].repeat(32),
  thumbnail: '',
  size: { w: 1, h: 2, d: 0.1 },
  triangles: 120,
  textures: 0,
  yawOffsetDeg: grade === 'white' ? 90 : 0,
  solid: grade === 'white',
  usedCount: 0,
  ...over,
});
function models(category: ModelCategory) {
  return [model('rough', category), model('white', category), model('fine', category)];
}
const prop = {
  ...placeModel(model('white'), []),
  x: 3,
  z: 5,
  yM: 1.25,
  scale: 1.8,
  yawDeg: 33,
  en: 'window',
};
afterEach(() => vi.unstubAllGlobals());
it.each(['prop', 'scene'] as const)(
  'retains %s placement, dimensions, prompt and flags over a round trip',
  (category) => {
    const all = models(category);
    const initial = { ...prop, ...toModelRef(all[1]), category };
    const next = switchPropGrade(initial, all, all[2].id);
    expect(next).toMatchObject({
      modelId: all[2].id,
      url: all[2].url,
      id: initial.id,
      en: 'window',
      x: 3,
      z: 5,
      yM: 1.25,
      yawDeg: 33,
      scale: 1.8,
    });
    expect(next.white).toBeUndefined();
    expect(next.solid).toBeUndefined();
    expect(next.yawOffsetDeg).toBeUndefined();
    expect(placementOf(next).ref.size).toEqual(placementOf(initial).ref.size);
    expect(switchPropGrade(next, all, all[1].id)).toEqual(initial);
    expect(validateStageProps([next]).ok).toBe(true);
  },
);
it('never infers a group from equal names, other categories or stale IDs', () => {
  const all = [
    ...models('prop'),
    ...models('scene'),
    model('fine', 'prop', { id: 'unrelated', modelGroup: '街道' }),
    model('rough', 'prop', { id: 'built-in', builtin: true }),
  ];
  expect(gradeOptions(all, prop, 'prop').map((m) => m.grade)).toEqual(['white', 'rough', 'fine']);
  expect(gradeOptions(all, { ...prop, url: 'old' }, 'prop')).toHaveLength(0);
  expect(switchPropGrade(prop, all, 'unrelated')).toBe(prop);
  expect(switchPropGrade(prop, all, 'scene-fine')).toBe(prop);
  expect(gradeOptions([model('white', 'prop', { modelGroup: undefined })], prop, 'prop')).toEqual([]);
});
it('replaces the selected stand-in or prop without making a generator call', async () => {
  const all = [...models('character'), ...models('prop')];
  const mocked = vi.fn(async () => Response.json({ models: all }));
  vi.stubGlobal('fetch', mocked);
  const actor = {
    id: 'a',
    name: '阿七',
    x: 1,
    z: 4,
    facingDeg: 33,
    standIn: toModelRef(model('rough', 'character')),
  };
  const onChange = vi.fn(),
    onStandIn = vi.fn();
  render(<StageGradePicker props={[prop]} actors={[actor]} onChange={onChange} onStandIn={onStandIn} />);
  fireEvent.click(screen.getByText('切换模型档位'));
  fireEvent.change(await screen.findByLabelText('阿七 · a 的档位'), { target: { value: 'character-fine' } });
  expect(onStandIn).toHaveBeenCalledWith('a', model('fine', 'character'));
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('窗框 · ' + prop.id + ' 的档位'), {
    target: { value: 'prop-rough' },
  });
  expect(onChange).toHaveBeenCalledWith([
    expect.objectContaining({ modelId: 'prop-rough', x: 3, yM: 1.25, yawDeg: 33 }),
  ]);
  expect(mocked).toHaveBeenCalledTimes(1);
  expect(mocked).toHaveBeenCalledWith('/api/stage-models', expect.objectContaining({ cache: 'no-store' }));
});

it('explains why a posed actor still shows a mannequin and leaves pose and stand-in untouched', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ models: models('character') })),
  );
  const actor = {
    id: 'a',
    name: '阿七',
    x: 1,
    z: 4,
    facingDeg: 33,
    standIn: toModelRef(model('rough', 'character')),
  };
  const onStandIn = vi.fn();
  const options = { props: [], onChange: vi.fn(), onStandIn };
  const { rerender } = render(
    <StageGradePicker {...options} actors={[{ ...actor, posePreset: 'pointing' }]} />,
  );
  fireEvent.click(screen.getByText('切换模型档位'));
  const control = await screen.findByLabelText('阿七 · a 的档位');
  expect(control).toHaveAccessibleDescription(/指向.*人偶.*姿态未设/);
  expect(control).toHaveValue('character-rough');
  rerender(<StageGradePicker {...options} actors={[actor]} />);
  expect(screen.getByLabelText('阿七 · a 的档位')).not.toHaveAttribute('aria-describedby');
  expect(onStandIn).not.toHaveBeenCalled();
});
