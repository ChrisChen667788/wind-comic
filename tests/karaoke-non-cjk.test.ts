/**
 * issue #2:卡拉 OK 字幕(商业题材默认用它)对俄文、带重音的拉丁文。
 * 原来「词」只认 ASCII:俄文逐个字母闪亮,字宽又按汉字算 —— 折行多出一行、字号被缩到看不清。
 */
import { describe, expect, it } from 'vitest';
import { buildKaraokeAss, tokenDisplayWidth, tokenizeForKaraoke } from '@/lib/ass-karaoke';

const RU = 'Ты где пропадал всю ночь? Я ждал тебя под дождём.';
/** 这一行被缩到多大(没有缩就是样式里的字号) */
const fontSizeOf = (text: string) => {
  const ass = buildKaraokeAss([{ text, startSec: 0, durSec: 3 }], { w: 720, h: 1280, fontName: 'F', vertical: true });
  const base = Number(/^Style: Default,F,(\d+),/m.exec(ass)![1]);
  return Number(/\{\\fs(\d+)\}/.exec(ass)?.[1] ?? base);
};

describe('issue #2 · 卡拉 OK 字幕的拆词和字宽', () => {
  it('俄文按词亮起,不逐个字母', () => {
    expect(tokenizeForKaraoke('Ты где, Ваня?')).toEqual(['Ты ', 'где', ', ', 'Ваня', '?']);
  });

  it('带重音的拉丁文不从词中间断开(分解形式的重音也一样)', () => {
    expect(tokenizeForKaraoke('Dónde estás')).toEqual(['Dónde ', 'estás']);
    expect(tokenizeForKaraoke('café ya')).toEqual(['café ', 'ya']);
  });

  it('西里尔字母不按汉字算宽;竖屏两句话的俄文字幕字号够看', () => {
    expect(tokenDisplayWidth('Привет')).toBeCloseTo(6 * 0.6, 5);
    expect(fontSizeOf(RU), '修前是 25 左右').toBeGreaterThan(40);
  });

  it('对照:中、日、韩、英的拆法和字宽不变', () => {
    expect(tokenizeForKaraoke('你好,AI 芯片')).toEqual(['你', '好', ',', 'AI ', '芯', '片']);
    expect(tokenizeForKaraoke('ずっと')).toEqual(['ず', 'っ', 'と']);
    expect(tokenizeForKaraoke('어디 갔어')).toEqual(['어', '디 ', '갔', '어']);
    expect(tokenizeForKaraoke("Don't go")).toEqual(["Don't ", 'go']);
    for (const [t, w] of [['你好', 2], ['ずっ', 2], ['어디', 2], ['ok', 1], ['……', 2]] as const) expect(tokenDisplayWidth(t), t).toBe(w);
  });
});
