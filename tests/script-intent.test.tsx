import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { breakDown, scriptBudget } from '@/lib/script-intent';
import { reviewedScript } from '@/lib/script-intent-server';
import { ScriptIntentPicker } from '@/components/create/script-intent-picker';

const text = '场景：月台\n小林：你回来啦。\n△ 列车进站\n场景：门口\n小麦：你回来啦。';
afterEach(cleanup);
it('separates identical lines across scenes without asking an engine to paraphrase', () => {
  const value = reviewedScript(text, 'split', 5);
  if (!value?.ok) throw Error('parse failed');
  expect(
    value.script.shots.map((s) => [
      s.shotNumber,
      s.characters[0],
      s.dialogue,
      s.scriptSource?.scene,
      s.duration,
    ]),
  ).toEqual([
    [1, '小林', '你回来啦。', 1, 5],
    [2, undefined, '', 1, 5],
    [3, '小麦', '你回来啦。', 2, 5],
  ]);
  expect(value.check(value.script)).toBeUndefined();
  const copy = structuredClone(value.script);
  copy.shots[0].characters[0] = '小麦';
  expect(value.check(copy)).toContain('说话人');
  copy.shots.reverse();
  expect(value.check(copy)).toContain('顺序');
  copy.shots.splice(1, 1);
  expect(value.check(copy)).toContain('镜数');
  expect(scriptBudget(text, 'split', 5)).toEqual({ shotCount: 3, secondsPerShot: 5 });
  expect(scriptBudget(text, 'adapt', 5)).toEqual({});
});
it('shows the original line and rejects a changed second line even for a two-shot piece', () => {
  const unit = reviewedScript('Ana: Good day.\r\nKai: Goodbye.', 'split');
  if (!unit?.ok) throw Error('parse failed');
  unit.script.shots[1].dialogue = 'Good night.';
  expect(unit.check(unit.script)).toContain('第 2 行（镜 2）的对白');
});
it('distinguishes protected screen direction from motion that can be adjusted', () => {
  for (const mode of ['preserve', 'split'] as const) {
    const unit = reviewedScript(text, mode);
    if (!unit?.ok) throw Error('parse failed');
    unit.script.shots[1].action = '列车驶过';
    expect(!!unit.check(unit.script)).toBe(mode === 'preserve');
  }
});
it('keeps plain narration and its punctuation only when explicitly selected', () => {
  const result = breakDown('风起，灯亮。\n\n她仍在等。', 'preserve');
  expect(result).toMatchObject({
    ok: true,
    spoken: 2,
    shots: [
      { characters: ['旁白'], dialogue: '风起，灯亮。' },
      { line: 3, dialogue: '她仍在等。' },
    ],
  });
  expect(breakDown('街角还是从前的模样。', 'split')).toMatchObject({ ok: false });
  expect(reviewedScript(text, 'adapt')).toBeUndefined();
});
it.each(['甲：', '场景：桥上\n场景：桥下', '△', '甲：你好（挥手）。', '一句<会变>的台词', 'a'.repeat(32001)])(
  'rejects incomplete or silently transformed scripts %#',
  (v) => {
    expect(reviewedScript(v, 'preserve')).toMatchObject({ ok: false });
  },
);
it('counts silent shots and exposes the preview without hiding the source wording', () => {
  const change = vi.fn();
  render(
    <ScriptIntentPicker
      mode="split"
      change={change}
      preview={breakDown(text, 'split')}
      seconds={5}
      drafts={3}
    />,
  );
  expect(screen.getByText(/3 镜 · 2 段台词/)).toHaveTextContent('15 秒');
  fireEvent.click(screen.getByText('核对逐镜文本'));
  expect(screen.getByText(/小麦：你回来啦/)).toBeVisible();
  fireEvent.click(screen.getByLabelText('允许改写'));
  expect(change).toHaveBeenCalledWith('adapt');
});

it('blocks mismatched source metadata for identical speakers and repeated lines', () => {
  const r = reviewedScript('场景：一楼\n许星：请进。\n场景：二楼\n许星：请进。', 'split');
  if (!r?.ok) throw Error('parse failed');
  r.script.shots[1].scriptSource = r.script.shots[0].scriptSource;
  expect(r.check(r.script)).toContain('原稿出处');
});

it('identifies headings that would otherwise become spoken words', () => {
  expect(breakDown('场景：\n△ 车进站', 'preserve')).toMatchObject({
    ok: false,
    reason: expect.stringContaining('场景名称'),
  });
});
