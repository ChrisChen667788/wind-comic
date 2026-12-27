import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { breakDown } from '@/lib/script-intent';
import { reviewedScript } from '@/lib/script-intent-server';
import { speakerGroups, reviewSpeakers, speakerHint } from '@/lib/script-speakers';
import { ScriptSpeakers } from '@/components/create/script-speakers';

const text =
  '\n 场景：车站\r\n  林老师 ： 林老师，等一下。\r\n林海：快走。\r\n林川：父亲，等等。\r\n△ 林老师回头\r\n[[分页]]\r\n场景：教室\r\n林老师: 明天见。  \n';
const draft = breakDown(text, 'split');
afterEach(cleanup);

it('lists candidates without collapsing a family, and shows repeated labels across scenes', () => {
  if (!draft.ok) throw Error();
  expect([...speakerGroups(draft).keys()]).toEqual(['林老师', '林海', '林川']);
  expect(
    speakerGroups(draft)
      .get('林老师')!
      .map((s) => [s.scene, s.line]),
  ).toEqual([
    [1, 2],
    [2, 8],
  ]);
  expect(speakerHint('林老师', '林海')).toBe('可能是称谓');
  expect(speakerHint('林海', '林川')).toBe('');
  expect(speakerHint('小林海', '林海')).toBe('可能是别名');
  expect(speakerHint('ANNA', 'Anna')).toBe('写法相近');
  expect(reviewedScript(text, 'split')).toMatchObject({ ok: true });
});
it('compares complete names and titles without treating a standalone title as a surname', () => {
  expect(speakerHint('老师', '师明')).toBe('');
  expect(speakerHint('阿姨', '姨妈')).toBe('');
  expect(speakerHint('老师', '林老师')).toBe('');
  expect(speakerHint('老王', '老林')).toBe('');
  expect(speakerHint('小林', '林医生')).toBe('可能是称谓');
  expect(speakerHint('林医生', '小林')).toBe('可能是称谓');
  expect(speakerHint('𠮷叔叔', '𠮷田')).toBe('可能是称谓');
  expect(speakerHint('小A', 'Anna')).toBe('');
});
it('edits only a chosen prefix and keeps the other speaker, actions, line endings and all dialogue intact', () => {
  const proposal = reviewSpeakers(text, 'split', '林老师', '林海', [2]);
  if (!proposal.ok) throw Error(proposal.reason);
  expect(proposal.merge).toBe(true);
  expect(proposal.text).toEqual(text.replace('  林老师 ：', '  林海 ：'));
  const reviewed = reviewedScript(proposal.text, 'split', 5);
  if (!reviewed?.ok) throw Error();
  expect(reviewed.script.shots.map((s) => s.characters[0])).toEqual([
    '林海',
    '林海',
    '林川',
    undefined,
    '林老师',
  ]);
  expect(reviewed.script.shots[4].scriptSource?.document).toEqual({ line: 8, page: 2, paragraph: 2 });
  expect(reviewed.script.shots[0].dialogue).toBe('林老师，等一下。');
  expect(reviewed.check(reviewed.script)).toBeUndefined();
});
it.each(['场景', '画面', '动作', 'scene', '旁白', '甲：乙', '甲\n乙', '林老师', ''])(
  'rejects an invalid or structurally reserved target %#',
  (to) => {
    expect(reviewSpeakers(text, 'split', '林老师', to, [2]).ok).toBe(false);
  },
);
it.each([[2, 2], [1], [3], [2, 99], []].map((lines) => [lines] as const))(
  'rejects stale, duplicated and missing choices %#',
  (lines) => {
    expect(reviewSpeakers(text, 'split', '林老师', '林晨', lines).ok).toBe(false);
  },
);
it('never changes a line of unattributed narration, even with a matching name', () => {
  const original = '小雨走过站台。\n小雨：等一下。\n△ 小雨跑起来';
  const result = reviewSpeakers(original, 'preserve', '小雨', '苏晴', [2]);
  expect(result).toEqual({ ok: true, text: original.replace('小雨：', '苏晴：'), count: 1, merge: false });
});
function Editor() {
  const [source, setSource] = useState(text.replace(/\r\n/g, '\n'));
  const draft = breakDown(source, 'split');
  return (
    <>
      <textarea aria-label="稿件" value={source} onChange={(e) => setSource(e.target.value)} />
      {draft.ok && <ScriptSpeakers text={source} mode="split" draft={draft} update={setSource} />}
    </>
  );
}
it('requires confirmation, supports undo of a selected scene, and drops stale choices on manual editing', () => {
  render(<Editor />);
  const input = screen.getByLabelText('稿件') as HTMLTextAreaElement;
  const before = input.value;
  fireEvent.click(screen.getByText(/核对同名角色/));
  const select = () => fireEvent.change(screen.getByLabelText('选择原称呼'), { target: { value: '林老师' } });
  select();
  fireEvent.click(screen.getByLabelText(/第 1 场 · 第 2 行/));
  fireEvent.click(screen.getByText('林海 · 可能是称谓'));
  expect(input.value).toBe(before);
  fireEvent.click(screen.getByText('确认合并所选台词'));
  expect(input.value).toBe(before.replace('  林老师 ：', '  林海 ：'));
  fireEvent.click(screen.getByText('撤销上一次角色调整'));
  expect(input.value).toBe(before);
  select();
  fireEvent.click(screen.getByLabelText(/第 2 场 · 第 8 行/));
  fireEvent.change(screen.getByLabelText('改为已有角色或新名字'), { target: { value: '林晓' } });
  fireEvent.click(screen.getByText('确认使用新名字'));
  expect(input.value).toMatch(/林晓: 明天见/);
  fireEvent.change(input, { target: { value: input.value + '。' } });
  expect(screen.queryByText('撤销上一次角色调整')).toBeNull();
  expect(screen.queryByText('确认使用新名字')).toBeNull();
});
