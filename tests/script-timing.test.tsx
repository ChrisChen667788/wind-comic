import { afterEach, expect, it } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { breakDown } from '@/lib/script-intent';
import { planScriptTiming } from '@/lib/script-timing';
import { ScriptTimingPanel } from '@/components/create/script-timing-panel';
afterEach(cleanup);

function script(lines: string[]) {
  const parsed = breakDown(lines.join('\n'), 'split');
  if (!parsed.ok) throw Error(parsed.reason);
  return parsed;
}
const draft = script([
  '场景：车站',
  ...Array.from({ length: 16 }, () => '小雨：还来得及吗？'),
  '△ 车开走',
  '△ 片尾：活动规则以现场公示为准',
]);
it('plans a 90 second ad for 60 seconds and retains all lines plus a protected final shot', () => {
  const before = structuredClone(draft);
  const plan = planScriptTiming(draft, 5, 60);
  expect(plan).toMatchObject({
    initial: 9000,
    total: 6000,
    shortfall: 0,
    end: 500,
    reduction: 3000,
    conflicts: [],
  });
  expect(plan.rows.at(-1)).toMatchObject({ end: 500, cut: 0, duration: 500 });
  expect(plan.rows[16].action).toBe(200);
  expect(plan.rows[0].speech).toBeGreaterThan(0);
  expect(plan.rows[0].pause).toBe(60);
  expect(JSON.stringify(plan)).not.toMatch(/车站|小雨|来得及|现场/);
  expect(draft).toEqual(before);
});
it('marks where a cut runs out of time and keeps the additional card and long speech', () => {
  const unit = script(['场景：车站', '△ 列车开走', '场景：教室', '老师：' + '请按秩序排队上车。'.repeat(6)]);
  const plan = planScriptTiming(unit, 5, 6, 3.2);
  expect(plan.rows[1].extend).toBeGreaterThan(0);
  expect(plan.conflicts).toEqual([2]);
  expect(plan.shortfall).toBe(plan.minimum - 600);
  expect(plan.total).toEqual(plan.minimum);
  expect(plan.additionalCard).toBe(320);
  expect(plan.rows.every((row) => row.minimum === row.duration)).toBe(true);
});
it('balances rounding at every scale with no negative holds or padding', () => {
  const all = script([
    '张：去吗，今天？',
    'Ana: Café con leche.',
    'Иван: До завтра!',
    '윤：좋아요.',
    '空：さようなら。',
    '△ 开车',
    '△ 片尾：提示',
  ]);
  for (const seconds of [3, 5, 6, 10, 15]) {
    for (const target of [undefined, 1, 9, 18, 21, 29, 30, 33, 41, 77, 300]) {
      const p = planScriptTiming(all, seconds, target, 1.7);
      expect(p.rows.reduce((t, r) => t + r.duration, 0) + 170).toEqual(p.total);
      expect(p.rows.reduce((t, r) => t + r.cut, 0)).toEqual(p.reduction);
      expect(p.total).toBe(Math.max(p.minimum, Math.min(p.initial, (target ?? 999) * 100)));
      expect(p.rows.every((r) => r.cut >= 0 && r.cut <= r.spare && r.duration >= r.minimum)).toBe(true);
      expect(p.rows.slice(0, 5).every((r) => r.speech > 0)).toBe(true);
    }
  }
});
it('cannot shorten an all-card cut or count words that only mention the card as a title', () => {
  const cut = planScriptTiming(script(['△ 尾卡：说明', '△ 结束卡 合作单位']), 5, 1);
  expect(cut.total).toBe(1000);
  expect(cut.reducible).toBe(0);
  expect(planScriptTiming(script(['小雨：片尾要保留。', '△ 片尾曲响起']), 5, 1).end).toBe(0);
});
it.each([
  [0, 5, 0],
  [5, 0, 0],
  [Infinity, 5, 0],
  [5, 6, -1],
  [5, 6, Infinity],
  [5, 1.2, 0],
  [5, 1, 601],
])('rejects unusable fields %#', (shot, target, card) => {
  expect(() => planScriptTiming(draft, shot, target, card)).toThrow('检查');
});
it('keeps custom targets separate from the brief, updates conflict details and clears stale results', () => {
  const view = render(<ScriptTimingPanel script={draft} seconds={5} briefSeconds="60" />);
  fireEvent.click(screen.getByText(/按成片时长试排/));
  expect(screen.getByText(/目标 60 秒/)).toHaveTextContent('已压缩 30 秒');
  const field = screen.getByLabelText('试排目标（秒）');
  fireEvent.change(field, { target: { value: '20' } });
  expect(screen.getByText(/仍超出/)).toHaveTextContent('第 1 场');
  view.rerender(<ScriptTimingPanel script={draft} seconds={5} briefSeconds="90" />);
  fireEvent.click(screen.getByText('恢复简报目标 90 秒'));
  expect(screen.getByText(/目标 90 秒/)).toHaveTextContent('已压缩 0 秒');
  fireEvent.change(screen.getByLabelText('另加片尾预留（秒）'), { target: { value: '3.2' } });
  expect(screen.getByText(/对白 .* · 停顿/)).toHaveTextContent('片尾 8.2 秒');
  fireEvent.change(field, { target: { value: '-1' } });
  expect(screen.getByRole('alert')).toHaveTextContent('整数');
  expect(screen.queryByText(/下载时长表/)).toBeNull();
});
it('renders a long draft in batches and exports all rows in the plan', () => {
  const unit = script(Array(48).fill('小雨：我到了。'));
  render(<ScriptTimingPanel script={unit} seconds={5} />);
  fireEvent.click(screen.getByText(/按成片时长试排/));
  expect(screen.getAllByRole('listitem')).toHaveLength(40);
  fireEvent.click(screen.getByText(/还有 8 镜/));
  expect(screen.getAllByRole('listitem')).toHaveLength(48);
  expect(planScriptTiming(unit, 5).rows).toHaveLength(48);
});
