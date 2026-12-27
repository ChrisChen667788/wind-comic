import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { it, expect, vi, afterEach } from 'vitest';
import { breakDown } from '@/lib/script-intent';
import { storyContinuity, sourceRange } from '@/lib/story-continuity';
import { StoryContinuityPanel } from '@/components/create/story-continuity-panel';
afterEach(cleanup);
const base = ['场景：车站 · 上午', '△ 林海拿起钥匙', '场景：车门', '△ 林海把钥匙递给阿南', '场景：候车室'];
function review(lines: string[]) {
  const value = breakDown(lines.join('\n'), 'split');
  if (!value.ok) throw Error(value.reason);
  return storyContinuity(value);
}
it('shows only the last handoff and the incorrect drop, in the two relevant scenes', () => {
  const correct = review([...base, '△ 阿南放下钥匙']);
  expect(correct).toEqual({ actions: 3, matched: 3, findings: [] });
  const wrong = review([...base, '△ 林海放下钥匙', '△ 苏晴拿起雨伞']);
  expect(wrong.findings).toHaveLength(1);
  expect(wrong.findings[0]).toMatchObject({
    kind: '道具',
    previous: { line: 4, scene: 2, detail: '林海把钥匙递给阿南' },
    current: { line: 6, scene: 3, detail: '林海放下钥匙' },
  });
  expect(wrong.findings[0].message).toContain('阿南');
});
it('tracks separate props, action clauses, and a pickup after a drop', () => {
  expect(
    review([
      '△ 林海拿起钥匙。林海拿起伞，林海把钥匙交给小雨。',
      '△ 林海放下伞',
      '△ 小雨放下钥匙',
      '△ 林海拾起钥匙',
    ]).findings,
  ).toEqual([]);
  expect(review(['△ 林海拿起钥匙。林海递给小雨 钥匙。', '△ 林海放下钥匙']).findings[0].message).toContain(
    '小雨',
  );
});
it.each(['林海没有拿起钥匙', '林海想要拿起钥匙', '如果林海拿起钥匙', '他拿起钥匙', '林海假装拿起钥匙'])(
  'does not infer possession from %s',
  (sentence) => {
    expect(review(['△ ' + sentence, '△ 小雨拿起钥匙']).matched).toBe(1);
  },
);
it('does not turn quoted speech into actions or infer a handoff across a flashback', () => {
  expect(
    review(['林海：小雨拿起钥匙。', '△ 林海拿起钥匙', '场景：书房 · 闪回', '△ 小雨放下钥匙']).findings,
  ).toEqual([]);
});
it('compares explicit connected locations, time changes and exits, and clears presence on a cut', () => {
  const text = [
    '场景：站台 · 下午',
    '△ 林海进门',
    '△ 林海离场',
    '场景：街口 · 上午 · 接上场',
    '林海：等我。',
  ];
  expect(review(text).findings.map((f) => f.kind)).toEqual(['地点', '时间', '人物']);
  expect(review(text.map((t) => t.replace(' · 接上场', ''))).findings).toEqual([]);
  expect(review(text.map((t) => t.replace('接上场', '次日'))).findings).toEqual([]);
  expect(review([...text.slice(0, 3), '△ 林海入场', '林海：回来啦。']).findings).toEqual([]);
});
it('identifies the next contact only when a departed character participates again', () => {
  const result = review(['△ 林海退场', '△ 小雨拿起书', '△ 小雨把书交给林海', '林海：多谢。']);
  expect(result.findings.map((f) => f.kind)).toEqual(['人物']);
  expect(result.findings[0]).toMatchObject({ previous: { line: 1 }, current: { line: 3 } });
});
it('selects the actual repeated sentence across blank lines and Windows line endings', () => {
  const raw = '\r\n  场景：站台\r\n△ 接过书\r\n\r\n场景：教室\r\n△ 接过书\r\n';
  const range = sourceRange(raw, 5)!;
  const normalized = raw.replace(/\r\n/g, '\n');
  expect(range[0]).toBe(normalized.lastIndexOf('△'));
  expect(normalized.slice(...range)).toBe('△ 接过书');
  expect(sourceRange(raw, 6)).toBeUndefined();
});
it('navigates from each finding and clears when a corrected draft is loaded', () => {
  const before = breakDown([...base, '△ 林海放下钥匙'].join('\n'), 'split');
  const after = breakDown([...base, '△ 阿南放下钥匙'].join('\n'), 'split');
  if (!before.ok || !after.ok) throw Error();
  const locate = vi.fn();
  const view = render(<StoryContinuityPanel draft={before} locate={locate} />);
  fireEvent.click(screen.getByText(/剧本连戏检查/));
  fireEvent.click(screen.getByText(/镜 2 · 第 4 行/));
  fireEvent.click(screen.getByText(/镜 3 · 第 6 行/));
  expect(locate.mock.calls).toEqual([[4], [6]]);
  view.rerender(<StoryContinuityPanel draft={after} locate={locate} />);
  expect(screen.getByText(/未发现冲突/)).toBeVisible();
});

it('keeps place names containing day or night and treats only standalone pronouns as anonymous', () => {
  const report = review(['场景：外 · 夜市 · 夜', '△ 她拿起伞', '场景：内 · 日光厅 · 接上场', '△ 阿南拿起伞']);
  expect(report.matched).toBe(1);
  expect(report.findings.map(item => item.kind)).toEqual(['地点']);
});
