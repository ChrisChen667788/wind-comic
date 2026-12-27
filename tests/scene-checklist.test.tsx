import { afterEach, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { breakDown } from '@/lib/script-intent';
import { countSheet, planScenes, freshReview, sceneStatus, type Reviews } from '@/lib/scene-checklist';
import { SceneChecklist } from '@/components/create/scene-checklist';
const script = '场景：站台\n△ 列车离站\n场景：站台\n阿南：回家吧。\n旁白：雨停了。\n阿南：走吧。';
const parse = (s = script) => {
  const draft = breakDown(s, 'split');
  if (!draft.ok) throw Error(draft.reason);
  return draft;
};
const approve = (scene: number) => screen.getByLabelText('确认第 ' + scene + ' 场') as HTMLInputElement;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('groups by scene number even for identical titles and counts voice and action inputs separately', () => {
  const rows = planScenes(parse());
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ scene: 1, first: 1, count: 1, line: 2, roles: [], actions: 1, voices: 0 });
  expect(rows[1]).toMatchObject({
    scene: 2,
    first: 2,
    count: 3,
    line: 4,
    roles: ['阿南'],
    voices: 3,
    narrations: 1,
    actions: 0,
  });
});
it('asks for on-screen roles on a narration-only scene and accepts explicit empty shots', () => {
  const [row] = planScenes(parse('旁白：从前有座山。'));
  expect(sceneStatus(row, { ...freshReview, approved: true })).toMatchObject({
    approved: false,
    roleMissing: true,
  });
  expect(sceneStatus(row, { ...freshReview, empty: true, approved: true })).toMatchObject({
    approved: true,
    roleMissing: false,
  });
  expect(
    sceneStatus(row, {
      ...freshReview,
      extras: '林海、林海，阿南',
      question: '拍哪个角度？',
      approved: true,
    }),
  ).toEqual({ roles: ['林海', '阿南'], roleMissing: false, open: true, approved: false });
});
it('exports only counts, status and indices with no source, user-entered notes or project identifiers', () => {
  const rows = planScenes(parse());
  const reviews: Reviews = new Map([
    [
      1,
      {
        stamp: rows[0].stamp,
        review: { ...freshReview, extras: '林海', materials: '铜钥匙', approved: true },
      },
    ],
    [2, { stamp: rows[1].stamp, review: { ...freshReview, question: '需协调' } }],
  ]);
  const sheet = countSheet(rows, reviews);
  expect(sheet[0]).toMatchObject({ roles: 1, hasMaterialNotes: true, approved: true });
  expect(sheet[1]).toMatchObject({ openQuestion: true, approved: false });
  expect(JSON.stringify(sheet)).not.toMatch(/林海|阿南|铜钥匙|站台|离站|回家|协调/);
});
it('allows other scenes while a cast is missing, locates the right line and never generates', () => {
  const call = vi.fn(),
    locate = vi.fn();
  vi.stubGlobal('fetch', call);
  render(<SceneChecklist draft={parse()} locate={locate} />);
  expect(approve(1).disabled).toBe(true);
  fireEvent.click(approve(2));
  expect(approve(2).checked).toBe(true);
  fireEvent.click(screen.getByText(/第 2 场 · 站台/));
  expect(locate).toHaveBeenCalledWith(4);
  fireEvent.click(screen.getByText('仅看待确认'));
  expect(screen.queryByLabelText('确认第 2 场')).toBeNull();
  fireEvent.click(screen.getByText('确认本场无人出镜'));
  fireEvent.click(approve(1));
  expect(screen.getByText('全部场次已确认。')).toBeTruthy();
  expect(call).not.toHaveBeenCalled();
});
it('cancels only affected decisions on edits and blocks confirmation until an open question is resolved', () => {
  const v = render(<SceneChecklist draft={parse()} locate={vi.fn()} />);
  fireEvent.change(screen.getAllByLabelText('补充出镜角色')[0], { target: { value: '林海' } });
  fireEvent.click(approve(1));
  fireEvent.click(approve(2));
  fireEvent.change(screen.getAllByLabelText('还需准备的素材')[0], { target: { value: '道具' } });
  expect(approve(1).checked).toBe(false);
  fireEvent.click(approve(1));
  v.rerender(<SceneChecklist draft={parse(script.replace('回家', '回头'))} locate={vi.fn()} />);
  expect(approve(1).checked).toBe(true);
  expect(approve(2).checked).toBe(false);
  const question = screen.getAllByLabelText('待确认问题')[1];
  fireEvent.change(question, { target: { value: '服装颜色' } });
  expect(approve(2).disabled).toBe(true);
  fireEvent.change(question, { target: { value: '' } });
  expect(approve(2).disabled).toBe(false);
  expect(approve(2).checked).toBe(false);
});
it('paginates long scripts and exposes later scenes without losing earlier confirmations', () => {
  render(
    <SceneChecklist draft={parse(Array(12).fill('场景：桥\n阿南：等等。').join('\n'))} locate={vi.fn()} />,
  );
  fireEvent.click(approve(1));
  expect(screen.queryByLabelText('确认第 12 场')).toBeNull();
  fireEvent.click(screen.getByText(/继续查看/));
  expect(approve(12).checked).toBe(false);
  expect(approve(1).checked).toBe(true);
});
